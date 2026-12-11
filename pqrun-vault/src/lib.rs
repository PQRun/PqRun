//! pqrun-vault — a Solana vault that releases funds only when presented with
//! a valid XMSS (hash-based, post-quantum) signature from pqrun-xmss.
//!
//! DEVNET DEMO. Experimental, unaudited. Do not use on mainnet or with
//! real funds.
//!
//! Fixed XMSS parameters (must match the client): n=20, w=16, h=6.
//!   - 64 one-time leaves per key, signature = 984 bytes (fits a legacy tx)
//!   - Hash: SHA-256 truncated to 20 bytes, domain-separated exactly as
//!     pqrun-xmss does: H(domain || parts...)
//!     domains: CHAIN=0x02, LEAF=0x03, NODE=0x04, MSG=0x05
//!
//! Vault account (PDA, seeds = ["pqrun-vault", root]):
//!   [0]      version = 1
//!   [1..21]  XMSS root (20 bytes)
//!   [21..41] XMSS pkSeed (20 bytes)
//!   [41..45] next_index u32 LE — the only leaf allowed to authorize next
//!   [45]     PDA bump
//!   account size 64 bytes (padding)
//!
//! Instructions:
//!   0 = Init     data: [0, root(20), pkSeed(20)]
//!                accounts: [payer (signer, writable), vault (writable),
//!                           system_program]
//!   1 = Withdraw data: [1, amount u64 LE, signature(984)]
//!                accounts: [vault (writable), recipient (writable)]
//!                Anyone may submit; the XMSS signature is the authority.
//!                Signed message:
//!                  "PQRUN-WITHDRAW-V1" || vault_key || recipient_key
//!                  || amount_le
//!                The signature's leaf index must equal next_index, which
//!                then increments — a used one-time key can never
//!                authorize twice (replay fails on-chain).
//!
//! Deposit = plain system transfer to the vault PDA. No instruction needed.

use solana_program::{
    account_info::{next_account_info, AccountInfo},
    entrypoint,
    entrypoint::ProgramResult,
    hash::hash,
    instruction::{AccountMeta, Instruction},
    msg,
    program::invoke_signed,
    program_error::ProgramError,
    pubkey::Pubkey,
    rent::Rent,
    sysvar::Sysvar,
};

pub const N: usize = 20; // truncated hash bytes
pub const W: u32 = 16; // Winternitz parameter
pub const H: usize = 6; // Merkle tree height -> 64 leaves
pub const LEN1: usize = 40; // message digits: ceil(8*20/4)
pub const LEN2: usize = 3; // checksum digits
pub const LEN: usize = LEN1 + LEN2; // 43 WOTS+ elements
pub const SIG_SIZE: usize = 4 + LEN * N + H * N; // 984
pub const VAULT_SIZE: usize = 64;

const DOM_CHAIN: u8 = 0x02;
const DOM_LEAF: u8 = 0x03;
const DOM_NODE: u8 = 0x04;
const DOM_MSG: u8 = 0x05;

entrypoint!(process_instruction);

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    instruction_data: &[u8],
) -> ProgramResult {
    match instruction_data.first() {
        Some(0) => init(program_id, accounts, &instruction_data[1..]),
        Some(1) => withdraw(program_id, accounts, &instruction_data[1..]),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

fn init(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if data.len() != 2 * N {
        return Err(ProgramError::InvalidInstructionData);
    }
    let root = &data[..N];
    let pk_seed = &data[N..];

    let iter = &mut accounts.iter();
    let payer = next_account_info(iter)?;
    let vault = next_account_info(iter)?;
    let system_program = next_account_info(iter)?;

    let (expected, bump) =
        Pubkey::find_program_address(&[b"pqrun-vault", root], program_id);
    if expected != *vault.key {
        msg!("vault address does not match PDA derived from root");
        return Err(ProgramError::InvalidArgument);
    }
    if vault.lamports() > 0 || !vault.data_is_empty() {
        msg!("vault already initialized");
        return Err(ProgramError::AccountAlreadyInitialized);
    }

    let rent = Rent::get()?;
    let lamports = rent.minimum_balance(VAULT_SIZE);
    // SystemProgram::CreateAccount, built by hand to avoid extra crates:
    // data = u32 discriminator 0 || lamports u64 LE || space u64 LE || owner
    let mut ix_data = Vec::with_capacity(4 + 8 + 8 + 32);
    ix_data.extend_from_slice(&0u32.to_le_bytes());
    ix_data.extend_from_slice(&lamports.to_le_bytes());
    ix_data.extend_from_slice(&(VAULT_SIZE as u64).to_le_bytes());
    ix_data.extend_from_slice(program_id.as_ref());
    let create_ix = Instruction {
        program_id: *system_program.key,
        accounts: vec![
            AccountMeta::new(*payer.key, true),
            // PDA must be marked signer; invoke_signed supplies the seeds
            AccountMeta::new(*vault.key, true),
        ],
        data: ix_data,
    };
    invoke_signed(
        &create_ix,
        &[payer.clone(), vault.clone(), system_program.clone()],
        &[&[b"pqrun-vault", root, &[bump]]],
    )?;

    let mut state = vault.try_borrow_mut_data()?;
    state[0] = 1;
    state[1..1 + N].copy_from_slice(root);
    state[1 + N..1 + 2 * N].copy_from_slice(pk_seed);
    state[41..45].copy_from_slice(&0u32.to_le_bytes());
    state[45] = bump;
    msg!("PQRun XMSS vault initialized (devnet demo, unaudited)");
    Ok(())
}

fn withdraw(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    if data.len() != 8 + SIG_SIZE {
        return Err(ProgramError::InvalidInstructionData);
    }
    let amount = u64::from_le_bytes(data[..8].try_into().unwrap());
    let sig = &data[8..];

    let iter = &mut accounts.iter();
    let vault = next_account_info(iter)?;
    let recipient = next_account_info(iter)?;

    if vault.owner != program_id {
        return Err(ProgramError::IncorrectProgramId);
    }

    let (root, pk_seed, next_index) = {
        let state = vault.try_borrow_data()?;
        if state.len() < VAULT_SIZE || state[0] != 1 {
            return Err(ProgramError::UninitializedAccount);
        }
        let mut root = [0u8; N];
        let mut pk_seed = [0u8; N];
        root.copy_from_slice(&state[1..1 + N]);
        pk_seed.copy_from_slice(&state[1 + N..1 + 2 * N]);
        let next_index = u32::from_le_bytes(state[41..45].try_into().unwrap());
        (root, pk_seed, next_index)
    };

    // The vault address must be the PDA of its stored root.
    let (expected, _) = Pubkey::find_program_address(&[b"pqrun-vault", &root], program_id);
    if expected != *vault.key {
        return Err(ProgramError::InvalidArgument);
    }

    // Replay protection: only the next unused leaf may authorize.
    let leaf = u32::from_be_bytes(sig[..4].try_into().unwrap());
    if leaf != next_index {
        msg!(
            "leaf index {} rejected: next unused leaf is {} (replay protection)",
            leaf,
            next_index
        );
        return Err(ProgramError::InvalidArgument);
    }
    if leaf >= (1u32 << H) {
        return Err(ProgramError::InvalidArgument);
    }

    // Signed message binds vault, recipient and amount.
    let mut message = Vec::with_capacity(17 + 32 + 32 + 8);
    message.extend_from_slice(b"PQRUN-WITHDRAW-V1");
    message.extend_from_slice(vault.key.as_ref());
    message.extend_from_slice(recipient.key.as_ref());
    message.extend_from_slice(&amount.to_le_bytes());

    if !xmss_verify(&root, &pk_seed, &message, sig) {
        msg!("XMSS signature verification failed");
        return Err(ProgramError::InvalidArgument);
    }

    // Keep the vault rent-exempt so it survives for the next withdrawal.
    let rent = Rent::get()?;
    let min_balance = rent.minimum_balance(VAULT_SIZE);
    let vault_balance = vault.lamports();
    if amount == 0 || vault_balance < amount.saturating_add(min_balance) {
        msg!("insufficient vault balance for amount + rent reserve");
        return Err(ProgramError::InsufficientFunds);
    }

    // Effects: consume the leaf first, then move lamports.
    {
        let mut state = vault.try_borrow_mut_data()?;
        state[41..45].copy_from_slice(&(next_index + 1).to_le_bytes());
    }
    **vault.try_borrow_mut_lamports()? -= amount;
    **recipient.try_borrow_mut_lamports()? += amount;
    msg!(
        "XMSS-authorized withdrawal: {} lamports, leaf {} consumed",
        amount,
        leaf
    );
    Ok(())
}

/// H(domain || parts...) truncated to N bytes — identical to pqrun-xmss.
fn h(domain: u8, parts: &[&[u8]]) -> [u8; N] {
    let total: usize = 1 + parts.iter().map(|p| p.len()).sum::<usize>();
    let mut buf = Vec::with_capacity(total);
    buf.push(domain);
    for part in parts {
        buf.extend_from_slice(part);
    }
    let digest = hash(&buf).to_bytes();
    let mut out = [0u8; N];
    out.copy_from_slice(&digest[..N]);
    out
}

fn message_digits(msg: &[u8]) -> [u8; LEN] {
    let digest = h(DOM_MSG, &[msg]);
    let mut digits = [0u8; LEN];
    // base-16 digits of the digest, high nibble first (matches pqrun-xmss)
    for i in 0..LEN1 {
        let byte = digest[i / 2];
        digits[i] = if i % 2 == 0 { byte >> 4 } else { byte & 0x0f };
    }
    let mut checksum: u32 = 0;
    for &d in digits[..LEN1].iter() {
        checksum += (W - 1) - d as u32;
    }
    for k in (0..LEN2).rev() {
        digits[LEN1 + k] = (checksum % W) as u8;
        checksum /= W;
    }
    digits
}

fn chain(pk_seed: &[u8; N], leaf: u32, elem: usize, value: &mut [u8; N], from: u8, steps: u8) {
    for s in 0..steps {
        let step = from + s;
        *value = h(
            DOM_CHAIN,
            &[
                pk_seed,
                &(leaf as u16).to_be_bytes(),
                &[elem as u8, step],
                value,
            ],
        );
    }
}

/// Verify a pqrun-xmss signature (n=20, w=16, h=6) against root + pkSeed.
pub fn xmss_verify(root: &[u8; N], pk_seed: &[u8; N], msg: &[u8], sig: &[u8]) -> bool {
    if sig.len() != SIG_SIZE {
        return false;
    }
    let leaf = u32::from_be_bytes(sig[..4].try_into().unwrap());
    if leaf >= (1u32 << H) {
        return false;
    }
    let digits = message_digits(msg);
    let mut off = 4;
    let mut pk_elems = Vec::with_capacity(LEN * N);
    for i in 0..LEN {
        let mut v = [0u8; N];
        v.copy_from_slice(&sig[off..off + N]);
        off += N;
        chain(pk_seed, leaf, i, &mut v, digits[i], (W as u8 - 1) - digits[i]);
        pk_elems.extend_from_slice(&v);
    }
    let mut node = h(DOM_LEAF, &[&pk_elems]);
    let mut idx = leaf;
    for _ in 0..H {
        let sibling = &sig[off..off + N];
        off += N;
        node = if idx % 2 == 0 {
            h(DOM_NODE, &[&node, sibling])
        } else {
            h(DOM_NODE, &[sibling, &node])
        };
        idx >>= 1;
    }
    node == *root
}
