package com.bidtix.auth.controller;

import com.bidtix.support.ApiTest;
import org.junit.jupiter.api.Test;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Who the caller is. The access token only carries an id and a role. */
class MeApiTest extends ApiTest {

    @Test
    void aLoggedInUserReadsTheirOwnAccount_andNothingSecret() throws Exception {
        UUID me = user("ORGANIZER");
        user("ORGANIZER");   // somebody else, who must not show

        mvc.perform(get("/api/v1/me").with(as(me, "ORGANIZER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value(me.toString()))
                .andExpect(jsonPath("$.email").value(me + "@test.dev"))
                .andExpect(jsonPath("$.fullName").value("Test ORGANIZER"))
                .andExpect(jsonPath("$.role").value("ORGANIZER"))
                .andExpect(jsonPath("$.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.status").doesNotExist());
    }

    @Test
    void withoutALogin_itIsUnauthorized() throws Exception {
        mvc.perform(get("/api/v1/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void aTokenOfAUserThatIsGone_isNotFound() throws Exception {
        mvc.perform(get("/api/v1/me").with(as(UUID.randomUUID(), "CUSTOMER")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("USER_NOTFOUND"));
    }
}
