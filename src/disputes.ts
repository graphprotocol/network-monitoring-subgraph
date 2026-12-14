// Disputes: what is open in the DisputeManager and when each one's deadline falls.
//
// Creation events carry the deadline (`cancellableAt`), except IndexingFeeDisputeCreated, whose
// deadline the contract computes the same way: the block's timestamp plus the dispute period.
// That one reads the period from the contract at the event's block. Every resolution event
// closes the dispute it names; conflicting query disputes emit one per side.

import { BigInt, Bytes, ethereum, log } from "@graphprotocol/graph-ts"
import {
  DisputeAccepted,
  DisputeCancelled,
  DisputeDrawn,
  DisputeLinked,
  DisputeManager,
  DisputeRejected,
  IndexingDisputeCreated,
  IndexingFeeDisputeCreated,
  QueryDisputeCreated,
} from "../generated/DisputeManager/DisputeManager"
import { Dispute } from "../generated/schema"

// ---- creation ------------------------------------------------------------------------

export function handleQueryDisputeCreated(event: QueryDisputeCreated): void {
  let p = event.params
  create(event, p.disputeId, "Query", p.indexer, p.fisherman, p.tokens, p.cancellableAt)
}

export function handleIndexingDisputeCreated(event: IndexingDisputeCreated): void {
  let p = event.params
  create(event, p.disputeId, "Indexing", p.indexer, p.fisherman, p.tokens, p.cancellableAt)
}

export function handleIndexingFeeDisputeCreated(event: IndexingFeeDisputeCreated): void {
  let p = event.params
  let period = DisputeManager.bind(event.address).try_disputePeriod()
  if (period.reverted) {
    // Cannot happen against the DisputeManager. Without a period there is no deadline to
    // report, and a guessed one would be worse than none.
    log.error("disputePeriod() reverted; dispute {} has no deadline", [p.disputeId.toHexString()])
    return
  }
  let cancellableAt = event.block.timestamp.plus(period.value)
  create(event, p.disputeId, "IndexingFee", p.indexer, p.fisherman, p.tokens, cancellableAt)
}

export function handleDisputeLinked(event: DisputeLinked): void {
  link(event.params.disputeId1, event.params.disputeId2)
  link(event.params.disputeId2, event.params.disputeId1)
}

// ---- resolution ----------------------------------------------------------------------

export function handleDisputeAccepted(event: DisputeAccepted): void {
  close(event, event.params.disputeId, "Accepted")
}

export function handleDisputeRejected(event: DisputeRejected): void {
  close(event, event.params.disputeId, "Rejected")
}

export function handleDisputeDrawn(event: DisputeDrawn): void {
  close(event, event.params.disputeId, "Drawn")
}

export function handleDisputeCancelled(event: DisputeCancelled): void {
  close(event, event.params.disputeId, "Cancelled")
}

// ---- helpers -------------------------------------------------------------------------

function create(
  event: ethereum.Event,
  id: Bytes,
  type: string,
  indexer: Bytes,
  fisherman: Bytes,
  deposit: BigInt,
  cancellableAt: BigInt
): void {
  let dispute = new Dispute(id)
  dispute.type = type
  dispute.status = "Pending"
  dispute.indexer = indexer
  dispute.fisherman = fisherman
  dispute.deposit = deposit
  dispute.createdAt = event.block.timestamp
  dispute.createdAtBlock = event.block.number
  dispute.createdTransaction = event.transaction.hash
  dispute.cancellableAt = cancellableAt
  dispute.save()
}

function link(id: Bytes, other: Bytes): void {
  let dispute = Dispute.load(id)
  if (dispute == null) {
    log.warning("linked a dispute never seen created: {}", [id.toHexString()])
    return
  }
  dispute.linkedDispute = other
  dispute.save()
}

function close(event: ethereum.Event, id: Bytes, status: string): void {
  let dispute = Dispute.load(id)
  if (dispute == null) {
    // Cannot happen when tracking starts at the DisputeManager's launch.
    log.warning("resolved a dispute never seen created: {}", [id.toHexString()])
    return
  }
  dispute.status = status
  dispute.closedAt = event.block.timestamp
  dispute.save()
}
