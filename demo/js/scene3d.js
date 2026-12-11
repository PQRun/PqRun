/*
 * PQRun 3D scene — Three.js (vendored r149, js/vendor/three.min.js).
 *
 * Pure presentation layer: reads simulation state owned by app.js and
 * renders it. No consensus or crypto logic lives here. If WebGL or
 * Three.js is unavailable, init() returns false and app.js keeps the
 * original 2D canvas.
 *
 * Performance: everything instanced or pooled (~a dozen draw calls),
 * pixel ratio capped, rendering skipped while the tab is hidden.
 */
(function () {
  'use strict';
  if (typeof THREE === 'undefined') { window.PQRunScene = null; return; }

  var COLORS = {
    honest: new THREE.Color('#2ee6a8'),
    waiting: new THREE.Color('#5b6b84'),
    adversary: new THREE.Color('#ff6b4a'),
    dead: new THREE.Color('#4a2320'),
    leader: new THREE.Color('#5ea8ff'),
    ecAlive: new THREE.Color('#7fb4ff'),
    ecWaiting: new THREE.Color('#4a5468'),
    ecBroken: new THREE.Color('#f0544f'),
    stall: new THREE.Color('#8a4a44')
  };

  var renderer, scene, camera, container;
  var xmssGroup, ecGroup, xmssCore, ecCore, xmssRing, ecRing;
  var nodeMesh, haloMesh, ecNodeMesh, ecHaloMesh;
  var pulseMesh, shardMesh, shockwaves = [];
  var basePos = [];        // fibonacci sphere positions (local)
  var nodeAnim = [];       // per-validator {alive:0..1, phase}
  var ecAnim = [];         // per-EC-node {brokenAmt:0..1}
  var prevEcBroken = 0;
  var prevPhase = '';
  var coreFlash = 0, ecFlash = 0;
  var cam = { theta: 0.6, phi: 1.12, radius: 34, tTheta: 0.6, tPhi: 1.12, tRadius: 34 };
  var lastInteract = 0, dragging = false;
  var tmpM = null, tmpV = null, tmpC = null, tmpQ = null, tmpS = null;
  var clockStart = performance.now();
  var active = false;

  function fibonacciSphere(n, radius) {
    var pts = [], golden = Math.PI * (3 - Math.sqrt(5));
    for (var i = 0; i < n; i++) {
      var y = 1 - (i / (n - 1)) * 2;
      var r = Math.sqrt(Math.max(0, 1 - y * y));
      var a = golden * i;
      pts.push(new THREE.Vector3(Math.cos(a) * r * radius, y * radius, Math.sin(a) * r * radius));
    }
    return pts;
  }

  function makeGlowTexture() {
    var c = document.createElement('canvas'); c.width = c.height = 128;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0.45)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
    return new THREE.CanvasTexture(c);
  }

  function buildCluster(isEC) {
    var group = new THREE.Group();
    var geo = new THREE.SphereGeometry(0.34, 20, 14);
    var mat = new THREE.MeshStandardMaterial({
      roughness: 0.25, metalness: 0.1, emissive: 0x111111
    });
    var mesh = new THREE.InstancedMesh(geo, mat, 100);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    var haloGeo = new THREE.PlaneGeometry(2.4, 2.4);
    var haloMat = new THREE.MeshBasicMaterial({
      map: makeGlowTexture(), transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending, side: THREE.DoubleSide
    });
    var halo = new THREE.InstancedMesh(haloGeo, haloMat, 100);
    halo.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    // faint mesh links between near neighbours for depth
    var pts = [], seen = {};
    for (var i = 0; i < 100; i++) {
      var dists = [];
      for (var j = 0; j < 100; j++) {
        if (i !== j) dists.push([basePos[i].distanceTo(basePos[j]), j]);
      }
      dists.sort(function (a, b) { return a[0] - b[0]; });
      for (var k = 0; k < 3; k++) {
        var j2 = dists[k][1], key = Math.min(i, j2) + '-' + Math.max(i, j2);
        if (!seen[key]) {
          seen[key] = 1;
          pts.push(basePos[i].x, basePos[i].y, basePos[i].z,
                   basePos[j2].x, basePos[j2].y, basePos[j2].z);
        }
      }
    }
    var linkGeo = new THREE.BufferGeometry();
    linkGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    var links = new THREE.LineSegments(linkGeo, new THREE.LineBasicMaterial({
      color: isEC ? 0x2a3d5c : 0x1d4a3a, transparent: true, opacity: 0.5
    }));

    // certificate core: glowing icosahedron + wire shell + orbit ring
    var core = new THREE.Group();
    var inner = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.15, 1),
      new THREE.MeshStandardMaterial({
        color: isEC ? 0x16283f : 0x123b2e,
        emissive: isEC ? 0x1d4a7a : 0x0f6b4a,
        emissiveIntensity: 0.9, roughness: 0.3, flatShading: true
      })
    );
    var shell = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.65, 1),
      new THREE.MeshBasicMaterial({
        color: isEC ? 0x5ea8ff : 0x2ee6a8, wireframe: true,
        transparent: true, opacity: 0.35
      })
    );
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(2.5, 0.035, 8, 90),
      new THREE.MeshBasicMaterial({
        color: isEC ? 0x5ea8ff : 0x2ee6a8, transparent: true, opacity: 0.7,
        blending: THREE.AdditiveBlending, depthWrite: false
      })
    );
    ring.rotation.x = Math.PI / 2.4;
    core.add(inner); core.add(shell); core.add(ring);
    core.userData = { inner: inner, shell: shell, ring: ring };

    group.add(links); group.add(mesh); group.add(halo); group.add(core);
    return { group: group, mesh: mesh, halo: halo, core: core, ring: ring };
  }

  function init(containerEl) {
    if (typeof THREE === 'undefined' || !containerEl) return false;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch (e) { return false; }
    if (!renderer || !renderer.getContext()) return false;

    container = containerEl;
    tmpM = new THREE.Matrix4(); tmpV = new THREE.Vector3();
    tmpC = new THREE.Color(); tmpQ = new THREE.Quaternion(); tmpS = new THREE.Vector3();

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    if ('outputColorSpace' in renderer) renderer.outputColorSpace = THREE.SRGBColorSpace;
    else renderer.outputEncoding = THREE.sRGBEncoding;
    container.appendChild(renderer.domElement);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.touchAction = 'none';
    renderer.domElement.style.cursor = 'grab';

    scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0a0c10);
    scene.fog = new THREE.FogExp2(0x0a0c10, 0.011);
    camera = new THREE.PerspectiveCamera(55, 1, 0.1, 300);

    scene.add(new THREE.AmbientLight(0x8899bb, 0.75));
    var key = new THREE.PointLight(0x2ee6a8, 1.6, 90); key.position.set(0, 6, 14); scene.add(key);
    var rim = new THREE.PointLight(0x5ea8ff, 1.1, 90); rim.position.set(-16, -8, -10); scene.add(rim);

    basePos = fibonacciSphere(100, 10);
    for (var i = 0; i < 100; i++) {
      nodeAnim.push({ alive: 1, phase: Math.random() * Math.PI * 2 });
      ecAnim.push({ brokenAmt: 0 });
    }

    var xm = buildCluster(false);
    xmssGroup = xm.group; nodeMesh = xm.mesh; haloMesh = xm.halo;
    xmssCore = xm.core; xmssRing = xm.ring;
    scene.add(xmssGroup);

    var ec = buildCluster(true);
    ecGroup = ec.group; ecNodeMesh = ec.mesh; ecHaloMesh = ec.halo;
    ecCore = ec.core; ecRing = ec.ring;
    ecGroup.visible = false;
    scene.add(ecGroup);

    // vote pulses (pooled instanced spheres, additive)
    pulseMesh = new THREE.InstancedMesh(
      new THREE.SphereGeometry(0.17, 10, 8),
      new THREE.MeshBasicMaterial({
        color: 0x9dffd9, transparent: true, opacity: 0.95,
        blending: THREE.AdditiveBlending, depthWrite: false
      }), 220);
    pulseMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    pulseMesh.frustumCulled = false;
    scene.add(pulseMesh);

    // shard particles for EC breaks (pooled)
    shardMesh = new THREE.InstancedMesh(
      new THREE.TetrahedronGeometry(0.16),
      new THREE.MeshBasicMaterial({
        color: 0xff8a80, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false
      }), 300);
    shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    shardMesh.frustumCulled = false;
    shardMesh.userData.parts = [];
    for (var s = 0; s < 300; s++) {
      shardMesh.userData.parts.push({ life: 0, pos: new THREE.Vector3(), vel: new THREE.Vector3(), rot: Math.random() * 6 });
    }
    scene.add(shardMesh);

    // background stars
    var starPts = [];
    for (var st = 0; st < 700; st++) {
      var v = new THREE.Vector3().randomDirection().multiplyScalar(70 + Math.random() * 60);
      starPts.push(v.x, v.y, v.z);
    }
    var starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(starPts, 3));
    scene.add(new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0x5b6b84, size: 0.55, sizeAttenuation: true,
      transparent: true, opacity: 0.8, fog: false
    })));

    bindOrbit(renderer.domElement);
    resize();
    window.addEventListener('resize', resize);
    active = true;
    return true;
  }

  function resize() {
    if (!renderer || !container) return;
    var w = container.clientWidth || 900, h = container.clientHeight || 560;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }

  function bindOrbit(el) {
    var pointers = {}, pinchDist = 0;
    el.addEventListener('pointerdown', function (e) {
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      dragging = true; lastInteract = performance.now();
      el.setPointerCapture(e.pointerId);
      el.style.cursor = 'grabbing';
    });
    el.addEventListener('pointermove', function (e) {
      if (!pointers[e.pointerId]) return;
      var prev = pointers[e.pointerId];
      pointers[e.pointerId] = { x: e.clientX, y: e.clientY };
      lastInteract = performance.now();
      var ids = Object.keys(pointers);
      if (ids.length === 2) {
        var a = pointers[ids[0]], b = pointers[ids[1]];
        var d = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchDist > 0) cam.tRadius = clamp(cam.tRadius * pinchDist / d, 18, 70);
        pinchDist = d;
      } else {
        cam.tTheta -= (e.clientX - prev.x) * 0.005;
        cam.tPhi = clamp(cam.tPhi - (e.clientY - prev.y) * 0.005, 0.35, 2.6);
      }
    });
    function up(e) {
      delete pointers[e.pointerId];
      if (!Object.keys(pointers).length) { dragging = false; pinchDist = 0; el.style.cursor = 'grab'; }
      lastInteract = performance.now();
    }
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', function (e) {
      e.preventDefault();
      lastInteract = performance.now();
      cam.tRadius = clamp(cam.tRadius * (e.deltaY > 0 ? 1.09 : 0.92), 18, 70);
    }, { passive: false });
  }

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function lerp(a, b, t) { return a + (b - a) * t; }

  function spawnShockwave(center, color) {
    var ring = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.05, 8, 80),
      new THREE.MeshBasicMaterial({
        color: color, transparent: true, opacity: 0.9,
        blending: THREE.AdditiveBlending, depthWrite: false
      })
    );
    ring.position.copy(center);
    ring.rotation.x = Math.PI / 2.4;
    scene.add(ring);
    shockwaves.push({ mesh: ring, t: 0 });
    if (shockwaves.length > 6) {
      var old = shockwaves.shift();
      scene.remove(old.mesh); old.mesh.geometry.dispose(); old.mesh.material.dispose();
    }
  }

  function spawnShards(worldPos) {
    var parts = shardMesh.userData.parts, spawned = 0;
    for (var i = 0; i < parts.length && spawned < 7; i++) {
      if (parts[i].life <= 0) {
        parts[i].life = 1;
        parts[i].pos.copy(worldPos);
        parts[i].vel.set((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 7);
        spawned++;
      }
    }
  }

  function setInstance(mesh, i, pos, scale, color) {
    tmpS.set(scale, scale, scale);
    tmpM.compose(pos, tmpQ, tmpS);
    mesh.setMatrixAt(i, tmpM);
    if (color) mesh.setColorAt(i, color);
  }

  function render(state, dtMs) {
    if (!active || document.hidden) return;
    var now = performance.now();
    var t = (now - clockStart) / 1000;
    var dt = Math.min(0.05, dtMs / 1000);
    var attack = state.mode === 'attack';
    var stalled = state.path === 'Stalled' && state.phase !== 'keygen';

    // cluster placement: attack splits into two globes
    var targetXmssX = attack ? 10.5 : 0;
    xmssGroup.position.x = lerp(xmssGroup.position.x, targetXmssX, 0.06);
    ecGroup.visible = attack;
    ecGroup.position.x = lerp(ecGroup.position.x, attack ? -10.5 : 0, 0.06);
    var targetRadius = attack ? 44 : 34;
    if (now - lastInteract > 4000) cam.tRadius = lerp(cam.tRadius, targetRadius, 0.02);

    // slow self-rotation; stall freezes the XMSS globe
    if (!stalled) xmssGroup.rotation.y += dt * 0.07;
    ecGroup.rotation.y += dt * 0.05;

    // finalize / stall events
    if (state.phase !== prevPhase) {
      if (state.phase === 'finalize') {
        coreFlash = 1;
        spawnShockwave(xmssGroup.position, 0x2ee6a8);
      } else if (state.phase === 'stall') {
        spawnShockwave(xmssGroup.position, 0xf0544f);
      }
      prevPhase = state.phase;
    }
    coreFlash = Math.max(0, coreFlash - dt * 1.6);

    // EC breaks spawn shards
    if (attack && state.ecBroken > prevEcBroken) {
      for (var b = prevEcBroken; b < state.ecBroken; b++) {
        tmpV.copy(basePos[b]).applyMatrix4(ecGroup.matrixWorld);
        spawnShards(tmpV);
      }
      ecFlash = 1;
    }
    if (!attack) prevEcBroken = 0; else prevEcBroken = state.ecBroken;
    ecFlash = Math.max(0, ecFlash - dt * 2);

    // ---- XMSS validators ----
    var validators = state.validators;
    for (var i = 0; i < 100; i++) {
      var v = validators[i];
      var anim = nodeAnim[i];
      if (!v) { // keygen still running: ghost nodes fading in
        anim.alive = lerp(anim.alive, 0.25, 0.05);
        tmpC.copy(COLORS.waiting).multiplyScalar(0.5);
        setInstance(nodeMesh, i, basePos[i], 0.7, tmpC);
        setInstance(haloMesh, i, basePos[i], 0.4, tmpC.multiplyScalar(0.2));
        continue;
      }
      anim.alive = lerp(anim.alive, v.dead ? 0 : 1, v.dead ? 0.08 : 0.12);
      var bob = Math.sin(t * 1.4 + anim.phase) * 0.14;
      tmpV.copy(basePos[i]).multiplyScalar(1 + bob / 10);
      tmpV.y -= (1 - anim.alive) * 3.2;              // dead nodes sink
      var stakeScale = 0.72 + Math.sqrt(v.stake * 100) * 0.5;
      var scale = stakeScale * (0.35 + 0.65 * anim.alive);
      if (i === state.leaderIdx && !v.dead) scale *= 1.45 + Math.sin(t * 6) * 0.12;
      scale *= 1 + v.glow * 0.55;

      if (v.dead) tmpC.copy(COLORS.dead);
      else if (v.adversary) tmpC.copy(COLORS.adversary).multiplyScalar(0.85 + Math.sin(t * 5 + anim.phase) * 0.3);
      else if (i === state.leaderIdx) tmpC.copy(COLORS.leader);
      else if (v.voted) tmpC.copy(COLORS.honest);
      else tmpC.copy(COLORS.waiting);
      if (stalled && !v.dead) tmpC.lerp(COLORS.stall, 0.55);
      tmpC.multiplyScalar(0.75 + v.glow * 0.9);
      setInstance(nodeMesh, i, tmpV, scale, tmpC);

      var haloScale = scale * (v.dead ? 0.25 : 1.1 + v.glow * 2.4);
      tmpC.multiplyScalar(v.dead ? 0.05 : 0.32 + v.glow * 0.55);
      // billboard halo toward camera
      tmpQ.copy(camera.quaternion);
      tmpS.set(haloScale, haloScale, haloScale);
      tmpM.compose(tmpV, tmpQ, tmpS);
      haloMesh.setMatrixAt(i, tmpM);
      haloMesh.setColorAt(i, tmpC);
      tmpQ.identity();
    }
    nodeMesh.instanceMatrix.needsUpdate = true;
    haloMesh.instanceMatrix.needsUpdate = true;
    if (nodeMesh.instanceColor) nodeMesh.instanceColor.needsUpdate = true;
    if (haloMesh.instanceColor) haloMesh.instanceColor.needsUpdate = true;

    // ---- EC validators (attack mode) ----
    if (attack) {
      for (var e2 = 0; e2 < 100; e2++) {
        var ea = ecAnim[e2];
        var broken = e2 < state.ecBroken;
        ea.brokenAmt = lerp(ea.brokenAmt, broken ? 1 : 0, 0.07);
        var ev = validators[e2];
        tmpV.copy(basePos[e2]);
        // shattered nodes drift outward and sink as they break
        tmpV.multiplyScalar(1 + ea.brokenAmt * 0.22);
        tmpV.y -= ea.brokenAmt * 4.5;
        var escale = (0.72 + Math.sqrt((ev ? ev.stake : 0.01) * 100) * 0.5) *
                     (1 - ea.brokenAmt * 0.75);
        if (broken) tmpC.copy(COLORS.ecBroken).multiplyScalar(1 - ea.brokenAmt * 0.65);
        else if (ev && ev.voted) tmpC.copy(COLORS.ecAlive);
        else tmpC.copy(COLORS.ecWaiting);
        setInstance(ecNodeMesh, e2, tmpV, Math.max(0.05, escale), tmpC);
        tmpQ.copy(camera.quaternion);
        var hs = escale * (broken ? 0.4 : 1.1);
        tmpS.set(hs, hs, hs);
        tmpM.compose(tmpV, tmpQ, tmpS);
        ecHaloMesh.setMatrixAt(e2, tmpM);
        ecHaloMesh.setColorAt(e2, tmpC.multiplyScalar(broken ? 0.12 : 0.3));
        tmpQ.identity();
      }
      ecNodeMesh.instanceMatrix.needsUpdate = true;
      ecHaloMesh.instanceMatrix.needsUpdate = true;
      if (ecNodeMesh.instanceColor) ecNodeMesh.instanceColor.needsUpdate = true;
      if (ecHaloMesh.instanceColor) ecHaloMesh.instanceColor.needsUpdate = true;
    } else {
      for (var e3 = 0; e3 < 100; e3++) ecAnim[e3].brokenAmt = 0;
    }

    // ---- cores ----
    [xmssCore, ecCore].forEach(function (core, idx) {
      var u = core.userData;
      u.inner.rotation.y += dt * 0.6; u.inner.rotation.x += dt * 0.25;
      u.shell.rotation.y -= dt * 0.35;
      u.ring.rotation.z += dt * 0.5;
      var flash = idx === 0 ? coreFlash : ecFlash;
      var s = 1 + flash * 0.55 + Math.sin(t * 2.2) * 0.04;
      core.scale.set(s, s, s);
      u.inner.material.emissiveIntensity = 0.85 + flash * 2.4;
    });
    if (stalled) xmssCore.userData.inner.material.emissive.setHex(0x7a2018);
    else xmssCore.userData.inner.material.emissive.setHex(0x0f6b4a);
    var ecDead = attack && state.ecBroken >= 40;
    ecCore.userData.inner.material.emissive.setHex(ecDead ? 0x7a2018 : 0x1d4a7a);

    // ---- vote pulses along arcs to the XMSS core ----
    var pulses = state.pulses, pi = 0;
    xmssGroup.updateMatrixWorld();
    for (var p = 0; p < pulses.length && pi < 220; p++) {
      var pulse = pulses[p];
      if (pulse.t >= 1) continue;
      var from = tmpV.copy(basePos[pulse.v.id]).applyMatrix4(xmssGroup.matrixWorld).clone();
      var to = xmssGroup.position;
      var mid = from.clone().add(to).multiplyScalar(0.5)
        .add(from.clone().sub(to).normalize().multiplyScalar(2.2));
      var tt = pulse.t, inv = 1 - tt;
      var pos = new THREE.Vector3(
        inv * inv * from.x + 2 * inv * tt * mid.x + tt * tt * to.x,
        inv * inv * from.y + 2 * inv * tt * mid.y + tt * tt * to.y,
        inv * inv * from.z + 2 * inv * tt * mid.z + tt * tt * to.z
      );
      setInstance(pulseMesh, pi++, pos, 0.7 + tt * 0.9, null);
    }
    for (; pi < 220; pi++) setInstance(pulseMesh, pi, tmpV.set(0, -999, 0), 0.001, null);
    pulseMesh.instanceMatrix.needsUpdate = true;

    // ---- shards ----
    var parts = shardMesh.userData.parts;
    for (var s2 = 0; s2 < parts.length; s2++) {
      var part = parts[s2];
      if (part.life > 0) {
        part.life -= dt * 0.85;
        part.pos.addScaledVector(part.vel, dt);
        part.vel.multiplyScalar(0.96);
        tmpQ.setFromEuler(new THREE.Euler(part.rot + t * 4, part.rot, 0));
        tmpS.setScalar(Math.max(0.01, part.life));
        tmpM.compose(part.pos, tmpQ, tmpS);
        shardMesh.setMatrixAt(s2, tmpM);
        tmpQ.identity();
      } else {
        setInstance(shardMesh, s2, tmpV.set(0, -999, 0), 0.001, null);
      }
    }
    shardMesh.instanceMatrix.needsUpdate = true;

    // ---- shockwaves ----
    shockwaves = shockwaves.filter(function (sw) {
      sw.t += dt * 1.15;
      var sc = 1 + sw.t * 13;
      sw.mesh.scale.set(sc, sc, sc);
      sw.mesh.material.opacity = Math.max(0, 0.9 * (1 - sw.t));
      if (sw.t >= 1) {
        scene.remove(sw.mesh);
        sw.mesh.geometry.dispose(); sw.mesh.material.dispose();
        return false;
      }
      return true;
    });

    // ---- camera ----
    if (!dragging && now - lastInteract > 3000 && !stalled) cam.tTheta += dt * 0.045;
    cam.theta = lerp(cam.theta, cam.tTheta, 0.07);
    cam.phi = lerp(cam.phi, cam.tPhi, 0.07);
    cam.radius = lerp(cam.radius, cam.tRadius, 0.07);
    camera.position.set(
      cam.radius * Math.sin(cam.phi) * Math.sin(cam.theta),
      cam.radius * Math.cos(cam.phi),
      cam.radius * Math.sin(cam.phi) * Math.cos(cam.theta)
    );
    camera.lookAt(0, 0, 0);
    scene.fog.density = lerp(scene.fog.density, stalled ? 0.02 : 0.011, 0.05);

    renderer.render(scene, camera);
  }

  window.PQRunScene = { init: init, render: render, resize: resize };
})();
