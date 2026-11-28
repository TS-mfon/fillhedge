import { chainIds, errorText, plain, readJson, viem, writeJson } from './operator.mjs';

export async function signTransaction(wallet, request) {
  const prepared = await wallet.prepareTransactionRequest({ ...request, account: wallet.account });
  const needsLasnaTip = wallet.chain?.id === chainIds.lasna && prepared.maxFeePerGas !== undefined &&
    (prepared.maxPriorityFeePerGas ?? 0n) === 0n;
  // Lasna rejects type-2 transactions with a zero tip, including RPC-prepared values.
  const transaction = needsLasnaTip ? {
    ...prepared, maxPriorityFeePerGas: 1n, maxFeePerGas: prepared.maxFeePerGas + 1n,
  } : prepared;
  const serialized = await wallet.signTransaction(transaction);
  return { serialized, transactionHash: viem.keccak256(serialized), nonce: prepared.nonce, sender: wallet.account.address };
}

export async function broadcast(client, { serialized, transactionHash }) {
  const reported = await client.sendRawTransaction({ serializedTransaction: serialized });
  if (reported.toLowerCase() !== transactionHash.toLowerCase()) {
    throw new Error(`RPC returned ${reported} for signed transaction ${transactionHash}`);
  }
}

async function receiptIfMined(client, hash) {
  try {
    return await client.getTransactionReceipt({ hash });
  } catch (error) {
    if (error instanceof viem.TransactionReceiptNotFoundError) return null;
    throw error;
  }
}

export async function waitForReceipt(client, hash) {
  return client.waitForTransactionReceipt({ hash, pollingInterval: 1_000, timeout: 90_000, checkReplacement: false });
}

export async function sendAndConfirm(client, wallet, request, onSigned = () => {}) {
  const signed = await signTransaction(wallet, request);
  onSigned(signed.transactionHash);
  let sendError;
  try {
    await broadcast(client, signed);
  } catch (error) {
    sendError = errorText(error);
  }
  let receipt;
  try {
    receipt = await waitForReceipt(client, signed.transactionHash);
  } catch (error) {
    throw new Error(`Transaction ${signed.transactionHash}: ${sendError || errorText(error)}`);
  }
  if (receipt.status !== 'success') throw new Error(`Transaction ${signed.transactionHash} reverted`);
  return receipt;
}

export function deploymentJournal(path, settings, networks) {
  const initial = { version: 1, settings: plain(settings), steps: {} };
  let state = readJson(path, true) ?? initial;
  if (state.version !== initial.version || JSON.stringify(state.settings) !== JSON.stringify(initial.settings)) {
    throw new Error(`${path} belongs to a different deployment configuration or build`);
  }

  function save(next) {
    writeJson(path, next, 0o600);
    state = next;
  }

  function saveStep(label, step) {
    save({ ...state, steps: { ...state.steps, [label]: step } });
  }

  async function settle(label, step) {
    const client = networks[step.network].public;
    const hash = step.transactionHash;
    let receipt = await receiptIfMined(client, hash);
    if (!receipt) {
      let sendError;
      try {
        await broadcast(client, step);
      } catch (error) {
        sendError = errorText(error);
      }
      console.log(`${label} ${hash}`);
      try {
        receipt = await waitForReceipt(client, hash);
      } catch (error) {
        throw new Error(`${label} ${hash}: ${sendError || errorText(error)}. Rerun with the same state file to resume.`);
      }
    }
    const { serialized: _serialized, ...publicStep } = step;
    const finalized = { ...publicStep, status: receipt.status, blockNumber: receipt.blockNumber.toString(), contractAddress: receipt.contractAddress };
    saveStep(label, finalized);
    if (receipt.status !== 'success') throw new Error(`${label} reverted at ${hash}; rerun to retry`);
    return finalized;
  }

  async function submit(label, network, wallet, request) {
    const previous = state.steps[label];
    if (previous?.status === 'success') return previous;
    if (previous?.status === 'pending') return settle(label, previous);
    const signed = await signTransaction(wallet, request);
    const pending = { status: 'pending', network, ...signed };
    saveStep(label, pending);
    return settle(label, pending);
  }

  return {
    get state() { return state; },
    submit,
    async recover() {
      for (const [label, step] of Object.entries(state.steps)) {
        if (step.status === 'pending') await settle(label, step);
      }
    },
    complete(manifest, sponsorSettings) {
      save({ ...state, manifest, sponsorSettings });
    },
  };
}
