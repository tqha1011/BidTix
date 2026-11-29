package com.bidtix.auction.controller;

import com.bidtix.auction.domain.AuctionStatus;
import com.bidtix.auction.dtos.AuctionDetailResponse;
import com.bidtix.auction.dtos.AuctionResponse;
import com.bidtix.auction.dtos.BidHistoryResponse;
import com.bidtix.auction.dtos.CreateAuctionRequest;
import com.bidtix.auction.service.AuctionService;
import com.bidtix.common.dtos.PageResponse;
import com.bidtix.config.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.UUID;

/** Auctions. Creating one is an organizer endpoint; who owns the event is checked in the service. */
@RestController
@RequestMapping("/api/v1/auctions")
@RequiredArgsConstructor
public class AuctionController {

    private final AuctionService auctionService;

    /** Creates a SCHEDULED auction for one seat or one standing ticket and takes that ticket out of normal sale. */
    @PostMapping
    @PreAuthorize("hasRole('ORGANIZER')")
    public ResponseEntity<AuctionResponse> createAuction(@Valid @RequestBody CreateAuctionRequest request,
                                                         Principal principal) {
        return ResponseEntity.status(HttpStatus.CREATED)
                .body(auctionService.createAuction(CurrentUser.publicId(principal), request));
    }

    /**
     * Calls off an auction nobody has bid on (SCHEDULED, or LIVE without bids) and puts its ticket back on sale. 409
     * {@code AUCTION_NOT_CANCELLABLE} otherwise. Only the event's organizer.
     */
    @PostMapping("/{auctionPublicId}/cancel")
    @PreAuthorize("hasRole('ORGANIZER')")
    public AuctionResponse cancel(@PathVariable UUID auctionPublicId, Principal principal) {
        return auctionService.cancelAuction(CurrentUser.publicId(principal), auctionPublicId);
    }

    /** One auction, and whether the caller leads it; 404 {@code AUCTION_NOT_FOUND}. */
    @GetMapping("/{auctionPublicId}")
    public AuctionDetailResponse get(@PathVariable UUID auctionPublicId, Principal principal) {
        return auctionService.getAuctionDetail(CurrentUser.publicId(principal), auctionPublicId);
    }

    /** The accepted bids of one auction, highest first, with the bidders' names. */
    @GetMapping("/{auctionPublicId}/bids")
    public PageResponse<BidHistoryResponse> bids(@PathVariable UUID auctionPublicId,
                                                 @RequestParam(defaultValue = "0") int page,
                                                 @RequestParam(defaultValue = "20") int size) {
        return auctionService.listBids(auctionPublicId, page, size);
    }

    /**
     * Auctions, soonest ending first. Any logged-in user. Without {@code status} only open auctions (SCHEDULED, LIVE)
     * are listed; {@code eventPublicId} narrows the list to one event.
     */
    @GetMapping
    public PageResponse<AuctionResponse> list(@RequestParam(required = false) AuctionStatus status,
                                              @RequestParam(required = false) UUID eventPublicId,
                                              @RequestParam(defaultValue = "0") int page,
                                              @RequestParam(defaultValue = "20") int size) {
        return auctionService.listAuctions(status, eventPublicId, page, size);
    }
}
