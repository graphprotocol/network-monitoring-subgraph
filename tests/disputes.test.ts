import {
  assert,
  describe,
  test,
  clearStore,
  afterEach,
  createMockedFunction,
  newMockEvent,
} from "matchstick-as/assembly/index"
import { Address, BigInt, Bytes, ethereum } from "@graphprotocol/graph-ts"
import {
  handleDisputeAccepted,
  handleDisputeCancelled,
  handleDisputeDrawn,
  handleDisputeLinked,
  handleIndexingDisputeCreated,
  handleIndexingFeeDisputeCreated,
  handleQueryDisputeCreated,
} from "../src/disputes"
import {
  DisputeAccepted,
  DisputeCancelled,
  DisputeDrawn,
  DisputeLinked,
  IndexingDisputeCreated,
  IndexingFeeDisputeCreated,
  QueryDisputeCreated,
} from "../generated/DisputeManager/DisputeManager"

const DISPUTE_MANAGER = Address.fromString("0x2FE023a575449AcB698648eD21276293Fa176f96")
const D1 = Bytes.fromHexString("0x1111111111111111111111111111111111111111111111111111111111111111")
const D2 = Bytes.fromHexString("0x2222222222222222222222222222222222222222222222222222222222222222")
const INDEXER = Address.fromString("0x000000000000000000000000000000000000000a")
const FISHERMAN = Address.fromString("0x00000000000000000000000000000000000000f1")

const CREATED_AT = 1_000_000
const PERIOD = 28 * 24 * 3600

function at<T extends ethereum.Event>(event: T, timestamp: i32): T {
  event.address = DISPUTE_MANAGER
  event.block.timestamp = BigInt.fromI32(timestamp)
  return event
}

function head(id: Bytes): ethereum.EventParam[] {
  return [
    new ethereum.EventParam("disputeId", ethereum.Value.fromFixedBytes(id)),
    new ethereum.EventParam("indexer", ethereum.Value.fromAddress(INDEXER)),
    new ethereum.EventParam("fisherman", ethereum.Value.fromAddress(FISHERMAN)),
    new ethereum.EventParam("tokens", ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(10000))),
  ]
}

function uint(name: string, value: i32): ethereum.EventParam {
  return new ethereum.EventParam(name, ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(value)))
}

function queryDispute(id: Bytes): void {
  let event = at(changetype<QueryDisputeCreated>(newMockEvent()), CREATED_AT)
  event.parameters = head(id)
  event.parameters.push(new ethereum.EventParam("subgraphDeploymentId", ethereum.Value.fromFixedBytes(D2)))
  event.parameters.push(new ethereum.EventParam("attestation", ethereum.Value.fromBytes(Bytes.fromHexString("0x01"))))
  event.parameters.push(uint("stakeSnapshot", 1))
  event.parameters.push(uint("cancellableAt", CREATED_AT + PERIOD))
  handleQueryDisputeCreated(event)
}

function indexingDispute(id: Bytes): void {
  let event = at(changetype<IndexingDisputeCreated>(newMockEvent()), CREATED_AT)
  event.parameters = head(id)
  event.parameters.push(new ethereum.EventParam("allocationId", ethereum.Value.fromAddress(INDEXER)))
  event.parameters.push(new ethereum.EventParam("poi", ethereum.Value.fromFixedBytes(D2)))
  event.parameters.push(uint("blockNumber", 1))
  event.parameters.push(uint("stakeSnapshot", 1))
  event.parameters.push(uint("cancellableAt", CREATED_AT + PERIOD))
  handleIndexingDisputeCreated(event)
}

function indexingFeeDispute(id: Bytes): void {
  createMockedFunction(DISPUTE_MANAGER, "disputePeriod", "disputePeriod():(uint64)").returns([
    ethereum.Value.fromUnsignedBigInt(BigInt.fromI32(PERIOD)),
  ])
  let event = at(changetype<IndexingFeeDisputeCreated>(newMockEvent()), CREATED_AT)
  event.parameters = head(id)
  event.parameters.push(new ethereum.EventParam("payer", ethereum.Value.fromAddress(FISHERMAN)))
  event.parameters.push(new ethereum.EventParam("agreementId", ethereum.Value.fromFixedBytes(Bytes.fromHexString("0x0123456789abcdef0123456789abcdef"))))
  event.parameters.push(new ethereum.EventParam("poi", ethereum.Value.fromFixedBytes(D2)))
  event.parameters.push(uint("entities", 1))
  event.parameters.push(uint("stakeSnapshot", 1))
  handleIndexingFeeDisputeCreated(event)
}

function assertDispute(id: Bytes, field: string, value: string): void {
  assert.fieldEquals("Dispute", id.toHexString(), field, value)
}

describe("Disputes", () => {
  afterEach(() => {
    clearStore()
  })

  test("a query dispute opens pending, with the event's deadline", () => {
    queryDispute(D1)
    assertDispute(D1, "type", "Query")
    assertDispute(D1, "status", "Pending")
    assertDispute(D1, "indexer", INDEXER.toHexString())
    assertDispute(D1, "fisherman", FISHERMAN.toHexString())
    assertDispute(D1, "deposit", "10000")
    assertDispute(D1, "createdAt", CREATED_AT.toString())
    assertDispute(D1, "cancellableAt", (CREATED_AT + PERIOD).toString())
  })

  test("an indexing dispute opens pending", () => {
    indexingDispute(D1)
    assertDispute(D1, "type", "Indexing")
    assertDispute(D1, "cancellableAt", (CREATED_AT + PERIOD).toString())
  })

  test("an indexing fee dispute's deadline is the block time plus the dispute period", () => {
    indexingFeeDispute(D1)
    assertDispute(D1, "type", "IndexingFee")
    assertDispute(D1, "cancellableAt", (CREATED_AT + PERIOD).toString())
  })

  test("each resolution closes the dispute with its status and time", () => {
    queryDispute(D1)
    let event = at(changetype<DisputeAccepted>(newMockEvent()), CREATED_AT + 100)
    event.parameters = head(D1)
    handleDisputeAccepted(event)
    assertDispute(D1, "status", "Accepted")
    assertDispute(D1, "closedAt", (CREATED_AT + 100).toString())

    indexingDispute(D2)
    let cancelled = at(changetype<DisputeCancelled>(newMockEvent()), CREATED_AT + PERIOD)
    cancelled.parameters = head(D2)
    handleDisputeCancelled(cancelled)
    assertDispute(D2, "status", "Cancelled")
  })

  test("conflicting disputes link to each other and close separately", () => {
    queryDispute(D1)
    queryDispute(D2)
    let linked = at(changetype<DisputeLinked>(newMockEvent()), CREATED_AT)
    linked.parameters = [
      new ethereum.EventParam("disputeId1", ethereum.Value.fromFixedBytes(D1)),
      new ethereum.EventParam("disputeId2", ethereum.Value.fromFixedBytes(D2)),
    ]
    handleDisputeLinked(linked)
    assertDispute(D1, "linkedDispute", D2.toHexString())
    assertDispute(D2, "linkedDispute", D1.toHexString())

    let drawn = at(changetype<DisputeDrawn>(newMockEvent()), CREATED_AT + 5)
    drawn.parameters = head(D1)
    handleDisputeDrawn(drawn)
    assertDispute(D1, "status", "Drawn")
    assertDispute(D2, "status", "Pending")
  })

  test("resolving an unknown dispute creates nothing", () => {
    let event = at(changetype<DisputeAccepted>(newMockEvent()), CREATED_AT)
    event.parameters = head(D1)
    handleDisputeAccepted(event)
    assert.notInStore("Dispute", D1.toHexString())
  })
})
