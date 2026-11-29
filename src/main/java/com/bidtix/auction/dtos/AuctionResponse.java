package com.bidtix.auction.dtos;

import com.bidtix.auction.domain.Auction;
import com.bidtix.auction.domain.AuctionStatus;
import com.bidtix.event.domain.Event;
import com.bidtix.event.domain.Seat;
import com.bidtix.event.domain.TicketZone;

import java.time.Instant;
import java.util.UUID;

/**
 * What anybody may know about an auction, with the names of what is sold, so a client can show it without reading the
 * event and its seat map. The reserve price is deliberately not here: it is a hidden floor.
 */
public record AuctionResponse(
        UUID publicId,
        UUID eventPublicId,
        String eventTitle,
        UUID zonePublicId,
        String zoneName,
        UUID seatPublicId,
        String rowLabel,
        Integer seatNumber,
        long startPrice,
        long minIncrement,
        Long currentPrice,
        int bidCount,
        Instant startsAt,
        Instant endsAt,
        int antiSnipeWindowSec,
        int extensionSec,
        AuctionStatus status) {

    /**
     * The event, zone and seat are stored on the auction as internal ids, so the caller loads them. {@code seat} is null
     * for a standing ticket, and so are the three seat fields.
     */
    public static AuctionResponse from(Auction auction, Event event, TicketZone zone, Seat seat) {
        return new AuctionResponse(auction.getPublicId(), event.getPublicId(), event.getTitle(),
                zone.getPublicId(), zone.getName(),
                seat == null ? null : seat.getPublicId(), seat == null ? null : seat.getRowLabel(),
                seat == null ? null : seat.getSeatNumber(),
                auction.getStartPrice(), auction.getMinIncrement(), auction.getCurrentPrice(), auction.getBidCount(),
                auction.getStartsAt(), auction.getEndsAt(), auction.getAntiSnipeWindowSec(), auction.getExtensionSec(),
                auction.getStatus());
    }
}
