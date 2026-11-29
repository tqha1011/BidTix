// Types of the BidTix API. See README.md of this folder for the rules around them.

export type UUID = string;
/** ISO-8601 in UTC, e.g. "2026-12-29T15:10:29Z"; may carry a fraction of a second. */
export type Instant = string;
/** Whole Vietnamese dong. */
export type Vnd = number;

export type UserRole = 'CUSTOMER' | 'ORGANIZER' | 'ADMIN';
export type EventStatus = 'DRAFT' | 'PUBLISHED' | 'CANCELLED' | 'COMPLETED';
export type ZoneType = 'SEATED' | 'GENERAL_ADMISSION';
export type SeatStatus = 'AVAILABLE' | 'HELD' | 'SOLD' | 'RESERVED_FOR_AUCTION';
export type OrderStatus = 'PENDING_PAYMENT' | 'PAID' | 'EXPIRED' | 'CANCELLED' | 'REFUNDED';
export type OrderSource = 'BOOKING' | 'AUCTION';
export type TicketStatus = 'VALID' | 'USED' | 'CANCELLED';
export type AuctionStatus = 'SCHEDULED' | 'LIVE' | 'AWAITING_PAYMENT' | 'SETTLED' | 'FAILED' | 'CANCELLED';
export type PaymentStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED' | 'REFUND_PENDING' | 'REFUNDED';

export interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalElements: number;
  totalPages: number;
}

// ---------------------------------------------------------------- errors

export type ErrorCode =
  | 'INVALID_REQUEST' | 'UNAUTHORIZED' | 'INVALID_CREDENTIALS' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT'
  | 'CONCURRENT_UPDATE' | 'INTERNAL_ERROR' | 'TOO_MANY_REQUESTS' | 'RATE_LIMITER_UNAVAILABLE'
  | 'IDEMPOTENCY_KEY_REUSED' | 'IDEMPOTENCY_REQUEST_IN_PROGRESS' | 'EMAIL_ALREADY_EXISTS' | 'INVALID_REFRESH_TOKEN'
  | 'USER_NOTFOUND' | 'SEAT_UNAVAILABLE' | 'EVENT_NOTFOUND' | 'ZONE_NOTFOUND' | 'ORDER_NOTFOUND' | 'ORDER_NOT_PAYABLE'
  | 'ZONE_SOLD_OUT' | 'TICKET_LIMIT_EXCEEDED' | 'TICKET_NOT_FOUND' | 'TICKET_ALREADY_USED' | 'TICKET_CANCELLED'
  | 'CHECK_IN_NOT_OPEN' | 'VENUE_NOTFOUND' | 'VENUE_IN_USE' | 'ZONE_NAME_TAKEN' | 'EVENT_NOT_EDITABLE'
  | 'EVENT_HAS_NO_ZONES' | 'EVENT_NOT_ON_SALE' | 'AUCTION_NOT_FOUND' | 'AUCTION_NOT_CANCELLABLE'
  | 'EVENT_NOT_PUBLISHED' | 'INVALID_MONEY_BID' | 'BID_NO_LONGER_AVAILABLE';

export interface ProblemDetail {
  title: string;
  status: number;
  detail: string;
  instance: string;
  /** Missing on errors raised by the web framework itself. */
  code?: ErrorCode;
  errors?: { field: string; message: string }[];
  seatPublicIds?: UUID[];
  availableQuantity?: number;
  usedAt?: Instant;
}

// ---------------------------------------------------------------- auth

export interface RegisterRequest { email: string; password: string; fullName: string }
export interface RegisterResponse { id: UUID; email: string; fullName: string; role: UserRole }
export type MeResponse = RegisterResponse;
export interface LoginRequest { email: string; password: string }
export interface AccessTokenResponse { accessToken: string; tokenType: 'Bearer'; expiresIn: number }
export interface AccessTokenClaims { iss: string; sub: UUID; aud: string; iat: number; exp: number; roles: UserRole[] }

// ---------------------------------------------------------------- venues, events, zones, seats

export interface VenueRequest { name: string; address: string; city: string }
export interface VenueResponse extends VenueRequest { publicId: UUID }

export interface EventRequest {
  venuePublicId: UUID;
  title: string;
  description?: string | null;
  startsAt: Instant;
  endsAt: Instant;
  saleStartsAt: Instant;
  saleEndsAt: Instant;
  maxTicketsPerUser?: number;
}

export interface EventResponse {
  publicId: UUID;
  venuePublicId: UUID;
  title: string;
  description: string | null;
  startsAt: Instant;
  endsAt: Instant;
  saleStartsAt: Instant;
  saleEndsAt: Instant;
  maxTicketsPerUser: number;
  status: EventStatus;
}

export interface ZoneAvailabilityResponse {
  publicId: UUID;
  name: string;
  zoneType: ZoneType;
  price: Vnd;
  capacity: number;
  available: number;
}

export interface EventDetailResponse { event: EventResponse; zones: ZoneAvailabilityResponse[] }

export interface SeatRow { rowLabel: string; fromSeat: number; toSeat: number }

export type CreateZoneRequest =
  | { name: string; zoneType: 'SEATED'; price: Vnd; rows: SeatRow[] }
  | { name: string; zoneType: 'GENERAL_ADMISSION'; price: Vnd; capacity: number };

export interface UpdateZoneRequest { name: string; price: Vnd; capacity?: number }

export interface ZoneResponse {
  publicId: UUID;
  name: string;
  zoneType: ZoneType;
  price: Vnd;
  capacity: number;
  seatCount: number;
}

export interface SeatResponse { publicId: UUID; rowLabel: string; seatNumber: number; status: SeatStatus }

// ---------------------------------------------------------------- booking, orders, tickets

export type BookingRequest =
  | { eventPublicId: UUID; zonePublicId: UUID; seatPublicIds: UUID[] }
  | { eventPublicId: UUID; zonePublicId: UUID; quantity: number };

interface BookingResultBase {
  orderCode: string;
  status: OrderStatus;
  totalAmount: Vnd;
  currency: string;
  expiresAt: Instant;
  paidAt: Instant | null;
  /** The buyer's full name. */
  username: string;
  eventName: string;
  address: string;
  startsAt: Instant;
  endsAt: Instant;
}

export type BookingResult =
  | (BookingResultBase & { zoneType: 'SEATED'; tickets: { ticketPublicId: UUID; rowLabel: string; seatNumber: number }[] })
  | (BookingResultBase & { zoneType: 'GENERAL_ADMISSION'; quantity: number; tickets: { ticketPublicId: UUID }[] });

export interface OrderSummaryResponse {
  orderCode: string;
  source: OrderSource;
  status: OrderStatus;
  totalAmount: Vnd;
  currency: string;
  createdAt: Instant;
  expiresAt: Instant;
  paidAt: Instant | null;
  eventPublicId: UUID;
  eventTitle: string;
}

export interface OrderItemResponse {
  zonePublicId: UUID;
  zoneName: string;
  seatPublicId: UUID | null;
  rowLabel: string | null;
  seatNumber: number | null;
  quantity: number;
  unitPrice: Vnd;
}

export interface OrderDetailResponse { order: OrderSummaryResponse; items: OrderItemResponse[] }

export interface MyTicketResponse {
  /** Also the content of the QR code. */
  ticketPublicId: UUID;
  status: TicketStatus;
  eventPublicId: UUID;
  eventTitle: string;
  eventStartsAt: Instant;
  zoneName: string;
  rowLabel: string | null;
  seatNumber: number | null;
  orderCode: string;
  issuedAt: Instant;
}

export interface CheckInRequest { ticketPublicId: UUID }

export interface CheckInResponse {
  ticketPublicId: UUID;
  eventTitle: string;
  zoneName: string;
  rowLabel: string | null;
  seatNumber: number | null;
  ownerName: string;
  orderCode: string;
  usedAt: Instant;
}

export interface AdminTicketResponse {
  ticketPublicId: UUID;
  status: TicketStatus;
  usedAt: Instant | null;
  zonePublicId: UUID;
  zoneName: string;
  rowLabel: string | null;
  seatNumber: number | null;
  ownerPublicId: UUID;
  ownerEmail: string;
  orderCode: string;
  createdAt: Instant;
}

// ---------------------------------------------------------------- payment

export interface PaymentUrlResponse { paymentUrl: string }

export interface PaymentReturnResponse {
  orderCode: string;
  amount: Vnd;
  paidAtProvider: boolean;
  paymentStatus: PaymentStatus;
}

// ---------------------------------------------------------------- auctions

export interface CreateAuctionRequest {
  eventPublicId: UUID;
  zonePublicId: UUID;
  seatPublicId?: UUID;
  startPrice: Vnd;
  minIncrement: Vnd;
  reservePrice?: Vnd;
  startsAt: Instant;
  endsAt: Instant;
  antiSnipeWindowSec?: number;
  extensionSec?: number;
}

export interface AuctionResponse {
  publicId: UUID;
  eventPublicId: UUID;
  eventTitle: string;
  zonePublicId: UUID;
  zoneName: string;
  seatPublicId: UUID | null;
  rowLabel: string | null;
  seatNumber: number | null;
  startPrice: Vnd;
  minIncrement: Vnd;
  currentPrice: Vnd | null;
  bidCount: number;
  startsAt: Instant;
  endsAt: Instant;
  antiSnipeWindowSec: number;
  extensionSec: number;
  status: AuctionStatus;
}

export interface AuctionDetailResponse extends AuctionResponse { leading: boolean }

export interface BidRequest { amount: Vnd }

export interface PlaceBidResponse { bidderPublicId: UUID; auctionPublicId: UUID; amount: Vnd; username: string }

export interface BidHistoryResponse { bidderName: string; amount: Vnd; placedAt: Instant }

export interface LeaderboardEntryResponse { rank: number; bidderName: string; amount: Vnd }
