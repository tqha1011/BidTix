package com.bidtix.auction.dtos;

import com.fasterxml.jackson.annotation.JsonUnwrapped;

/**
 * One auction as one caller sees it: the fields of {@link AuctionResponse}, flat in the JSON, plus {@code leading},
 * true when the highest bid is the caller's own. It says nothing about who else leads. The server accepts a higher bid
 * from the leader (it may be how they reach the reserve), so a client uses this to warn first, and after a refused
 * retry to tell the bidder that their bid is in.
 */
public record AuctionDetailResponse(@JsonUnwrapped AuctionResponse auction, boolean leading) {
}
