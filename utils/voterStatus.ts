import { getNetworkProposalContract } from "config/contract";
import { fetchWithRpcFallback } from "utils/rpcUtils";

// keccak256("VoteProposal(bytes32,address)") - emitted by NetworkProposal when a
// voter calls execProposal. The voter address is not an indexed topic, so it is
// read out of the log data rather than used to filter.
const VOTE_PROPOSAL_TOPIC =
  "0x3b58f01618556cdc5e9f7b0f1f6dccbac40024bc1043f589bd4a324e3414cfad";

// ~7 days of PulseChain blocks at ~10.4s each. A vote older than a week already
// counts as a failure on the system page, so there is no reason to look further.
const LOOKBACK_BLOCKS = 60480;

export interface VoterStatus {
  balance: string;
  lastVoted: string | null;
}

/**
 * Reads a voter wallet's balance and the time it last voted, using our own RPC
 * list (the same endpoints and failover order as the rest of the app).
 *
 * The vote is the VoteProposal event emitted when the wallet calls
 * execProposal, so it is the on-chain record rather than an explorer's view of
 * it. Returns lastVoted as an ISO string, or null when the wallet has not voted
 * inside the lookback window.
 */
export async function fetchVoterStatus(address: string): Promise<VoterStatus> {
  const [headHex, balanceHex] = await Promise.all([
    fetchWithRpcFallback<string>("eth_blockNumber", []),
    fetchWithRpcFallback<string>("eth_getBalance", [address, "latest"]),
  ]);

  const head = parseInt(headHex, 16);
  const fromBlock = "0x" + Math.max(head - LOOKBACK_BLOCKS, 0).toString(16);

  const logs = await fetchWithRpcFallback<any[]>("eth_getLogs", [
    {
      address: getNetworkProposalContract(),
      fromBlock,
      toBlock: "latest",
      topics: [VOTE_PROPOSAL_TOPIC],
    },
  ]);

  const wanted = address.toLowerCase().replace("0x", "");
  let lastBlock: number | null = null;

  for (const log of logs) {
    if (typeof log?.data !== "string" || log.data.length < 42) continue;
    if (!log.data.toLowerCase().endsWith(wanted)) continue;
    const block = parseInt(log.blockNumber, 16);
    if (lastBlock === null || block > lastBlock) {
      lastBlock = block;
    }
  }

  let lastVoted: string | null = null;
  if (lastBlock !== null) {
    const block = await fetchWithRpcFallback<any>("eth_getBlockByNumber", [
      "0x" + lastBlock.toString(16),
      false,
    ]);
    if (block?.timestamp) {
      lastVoted = new Date(parseInt(block.timestamp, 16) * 1000).toISOString();
    }
  }

  return {
    balance: formatWeiToEther(balanceHex),
    lastVoted,
  };
}

// Converts a hex wei value to a decimal PLS string without going through a
// float, so large balances keep their precision.
function formatWeiToEther(weiHex: string): string {
  const wei = BigInt(weiHex);
  const base = BigInt(10) ** BigInt(18);
  const whole = wei / base;
  const fraction = (wei % base).toString().padStart(18, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : `${whole}`;
}
