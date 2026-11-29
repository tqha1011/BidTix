package com.bidtix.auction.controller;

import com.bidtix.support.ApiTest;
import com.bidtix.support.Catalog;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** One auction and its bid history. */
class AuctionReadApiTest extends ApiTest {

    @Test
    void oneAuctionShowsItsPublicIds_butNeverTheReserve() throws Exception {
        UUID event = Catalog.event(jdbc, user("ORGANIZER"), "PUBLISHED");
        UUID zone = Catalog.seatedZone(jdbc, event, 1);
        UUID seat = Catalog.seats(jdbc, zone).get(0);
        UUID auction = auction(zone, seat);

        mvc.perform(get("/api/v1/auctions/{id}", auction).with(as(user("CUSTOMER"), "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publicId").value(auction.toString()))
                .andExpect(jsonPath("$.eventPublicId").value(event.toString()))
                .andExpect(jsonPath("$.zonePublicId").value(zone.toString()))
                .andExpect(jsonPath("$.seatPublicId").value(seat.toString()))
                .andExpect(jsonPath("$.startPrice").value(100000))
                .andExpect(jsonPath("$.status").value("LIVE"))
                .andExpect(jsonPath("$.reservePrice").doesNotExist());
    }

    /** A client shows an auction without reading its event and seat map as well. */
    @Test
    void anAuctionNamesItsEventZoneAndSeat_alsoInTheList() throws Exception {
        UUID event = Catalog.event(jdbc, user("ORGANIZER"), "PUBLISHED");
        UUID seated = Catalog.seatedZone(jdbc, event, 2);
        UUID standing = Catalog.standingZone(jdbc, event, 5, 4);
        UUID seatAuction = auction(seated, Catalog.seats(jdbc, seated).get(1));
        UUID standingAuction = auction(standing, null);
        UUID caller = user("CUSTOMER");

        mvc.perform(get("/api/v1/auctions/{id}", seatAuction).with(as(caller, "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.eventTitle").value("Concert"))
                .andExpect(jsonPath("$.zoneName").value("Seated " + seated))
                .andExpect(jsonPath("$.rowLabel").value("A"))
                .andExpect(jsonPath("$.seatNumber").value(2));
        mvc.perform(get("/api/v1/auctions?eventPublicId={event}", event).with(as(caller, "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[?(@.publicId == '%s')].rowLabel".formatted(seatAuction)).value("A"))
                .andExpect(jsonPath("$.items[?(@.publicId == '%s')].seatNumber".formatted(seatAuction)).value(2))
                .andExpect(jsonPath("$.items[?(@.publicId == '%s')].eventTitle".formatted(standingAuction)).value("Concert"))
                .andExpect(jsonPath("$.items[?(@.publicId == '%s')].zoneName".formatted(standingAuction))
                        .value("Standing " + standing));
        mvc.perform(get("/api/v1/auctions/{id}", standingAuction).with(as(caller, "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rowLabel").value(org.hamcrest.Matchers.nullValue()))
                .andExpect(jsonPath("$.seatNumber").value(org.hamcrest.Matchers.nullValue()));
    }

    /** Lets a client warn before a bidder outbids themselves, and tell a bidder whose answer got lost that it counted. */
    @Test
    void oneAuctionTellsTheCaller_andOnlyTheCaller_whetherTheyLead() throws Exception {
        UUID organizer = user("ORGANIZER");
        UUID event = Catalog.event(jdbc, organizer, "PUBLISHED");
        UUID auction = auction(Catalog.standingZone(jdbc, event, 5, 4), null);
        UUID an = user("CUSTOMER");
        UUID binh = user("CUSTOMER");

        expectLeading(auction, an, "CUSTOMER", false);   // nobody has bid yet

        placeBid(auction, an, 100_000);
        expectLeading(auction, an, "CUSTOMER", true);
        expectLeading(auction, binh, "CUSTOMER", false);
        expectLeading(auction, organizer, "ORGANIZER", false);

        placeBid(auction, binh, 110_000);
        expectLeading(auction, an, "CUSTOMER", false);
        expectLeading(auction, binh, "CUSTOMER", true);

        // the list is the same for everybody: it does not say
        mvc.perform(get("/api/v1/auctions?eventPublicId={event}", event).with(as(binh, "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].publicId").value(auction.toString()))
                .andExpect(jsonPath("$.items[0].leading").doesNotExist());
    }

    @Test
    void theBidHistoryIsListedHighestFirst_withNamesOnly() throws Exception {
        UUID event = Catalog.event(jdbc, user("ORGANIZER"), "PUBLISHED");
        UUID auction = auction(Catalog.standingZone(jdbc, event, 5, 4), null);
        bid(auction, named("An"), 100_000);
        bid(auction, named("Binh"), 120_000);
        bid(auction, named("Chi"), 150_000);

        mvc.perform(get("/api/v1/auctions/{id}/bids?size=2", auction).with(as(user("CUSTOMER"), "CUSTOMER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.totalElements").value(3))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].bidderName").value("Chi"))
                .andExpect(jsonPath("$.items[0].amount").value(150000))
                .andExpect(jsonPath("$.items[0].placedAt").exists())
                .andExpect(jsonPath("$.items[1].bidderName").value("Binh"))
                .andExpect(jsonPath("$.items[0].email").doesNotExist())
                .andExpect(jsonPath("$.items[0].bidderPublicId").doesNotExist());
    }

    @Test
    void anUnknownAuction_isNotFound_andALoginIsNeeded() throws Exception {
        for (String path : new String[]{"/api/v1/auctions/{id}", "/api/v1/auctions/{id}/bids"}) {
            mvc.perform(get(path, UUID.randomUUID()).with(as(user("CUSTOMER"), "CUSTOMER")))
                    .andExpect(status().isNotFound()).andExpect(jsonPath("$.code").value("AUCTION_NOT_FOUND"));
            mvc.perform(get(path, UUID.randomUUID())).andExpect(status().isUnauthorized());
        }
    }

    /** The fields of the auction stay at the root of the answer, next to {@code leading}. */
    private void expectLeading(UUID auction, UUID caller, String role, boolean leading) throws Exception {
        mvc.perform(get("/api/v1/auctions/{id}", auction).with(as(caller, role)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.publicId").value(auction.toString()))
                .andExpect(jsonPath("$.status").value("LIVE"))
                .andExpect(jsonPath("$.leading").value(leading))
                .andExpect(jsonPath("$.auction").doesNotExist());
    }

    private void placeBid(UUID auction, UUID bidder, long amount) throws Exception {
        mvc.perform(post("/api/v1/auctions/{id}/bids", auction).with(as(bidder, "CUSTOMER"))
                        .header("Idempotency-Key", UUID.randomUUID().toString())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"amount\":" + amount + "}"))
                .andExpect(status().is2xxSuccessful());
    }

    private UUID auction(UUID zone, UUID seat) {
        UUID publicId = UUID.randomUUID();
        jdbc.update("insert into auctions (public_id, event_id, zone_id, seat_id, start_price, min_increment, reserve_price, "
                + "starts_at, ends_at, status) select ?, z.event_id, z.id, (select id from seats where public_id = ?), "
                + "100000, 10000, 200000, now() - interval '1 hour', now() + interval '1 hour', 'LIVE' "
                + "from ticket_zones z where z.public_id = ?", publicId, seat, zone);
        return publicId;
    }

    private UUID named(String name) {
        UUID bidder = user("CUSTOMER");
        jdbc.update("update users set full_name = ? where public_id = ?", name, bidder);
        return bidder;
    }

    private void bid(UUID auction, UUID bidder, long amount) {
        jdbc.update("insert into bids (auction_id, bidder_id, amount) select a.id, u.id, ? from auctions a, users u "
                + "where a.public_id = ? and u.public_id = ?", amount, auction, bidder);
    }
}
