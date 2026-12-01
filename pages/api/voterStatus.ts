import type { NextApiRequest, NextApiResponse } from "next";
import { getNetworkProposalContract } from "config/contract";
import { fetchWithRpcFallback } from "utils/rpcUtils";

// keccak256("VoteProposal(bytes32,address)") - emitted by NetworkProposal when a
// voter calls execProposal. The voter itself is not indexed, so it is read out
// of the log data rather than used as a topic filter.
const VOTE_PROPOSAL_TOPIC =
  "0x3b58f01618556cdc5e9f7b0f1f6dccbac40024bc1043f589bd4a324e3414cfad";

// ~7 days of PulseChain blocks at ~10.4s each. Anything older than a week is
// already a failure state, so there is no reason to look further back.
const LOOKBACK_BLOCKS = 60480;

type VoterStatus = {
  balanceWei: string;
  lastVoteBlock: number | null;
  lastVoteTimestamp: number | null;
};

type ResponseData = Record<string, VoterStatus> | { error: string };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseData>
) {
  const addresses = String(req.query.addresses || "")
    .split(",")
    .map((address) => address.trim())
    .filter((address) => /^0x[0-9a-fA-F]{40}$/.test(address));

  if (addresses.length === 0) {
    return res.status(400).json({ error: "missing or invalid addresses" });
  }

  try {
    const headHex = await fetchWithRpcFallback<string>("eth_blockNumber", []);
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

    // Highest vote block per voter within the window.
    const lastBlockByVoter = new Map<string, number>();
    for (const log of logs) {
      if (typeof log?.data !== "string" || log.data.length < 42) continue;
      const voter = "0x" + log.data.slice(-40).toLowerCase();
      const block = parseInt(log.blockNumber, 16);
      const previous = lastBlockByVoter.get(voter);
      if (previous === undefined || block > previous) {
        lastBlockByVoter.set(voter, block);
      }
    }

    const result: Record<string, VoterStatus> = {};

    for (const address of addresses) {
      const balanceHex = await fetchWithRpcFallback<string>("eth_getBalance", [
        address,
        "latest",
      ]);

      const lastVoteBlock = lastBlockByVoter.get(address.toLowerCase()) ?? null;
      let lastVoteTimestamp: number | null = null;

      if (lastVoteBlock !== null) {
        const block = await fetchWithRpcFallback<any>("eth_getBlockByNumber", [
          "0x" + lastVoteBlock.toString(16),
          false,
        ]);
        if (block?.timestamp) {
          lastVoteTimestamp = parseInt(block.timestamp, 16);
        }
      }

      result[address] = {
        balanceWei: BigInt(balanceHex).toString(),
        lastVoteBlock,
        lastVoteTimestamp,
      };
    }

    res.setHeader("Cache-Control", "public, s-maxage=60, stale-while-revalidate=120");
    return res.status(200).json(result);
  } catch (error) {
    console.error("voterStatus failed:", error);
    return res.status(502).json({ error: "upstream rpc unavailable" });
  }
}
