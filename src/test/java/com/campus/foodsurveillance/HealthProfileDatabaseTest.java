package com.campus.foodsurveillance;

import com.campus.foodsurveillance.context.UserContext;
import com.campus.foodsurveillance.controller.HealthProfileController;
import com.campus.foodsurveillance.dto.HealthMemberDTO;
import com.campus.foodsurveillance.dto.HealthProfileDTO;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;

import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
@EnabledIfEnvironmentVariable(named = "FOOD_TEST_MYSQL_DIR", matches = ".+")
class HealthProfileDatabaseTest {
    @Autowired HealthProfileController api;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    private long owner;

    @BeforeEach void isolated() throws Exception {
        Path expected = Path.of(System.getenv("FOOD_TEST_MYSQL_DIR")).toRealPath();
        assertTrue(expected.getParent().getFileName().toString().startsWith("food-demo-"));
        assertEquals(expected, Path.of(db.queryForObject("SELECT @@datadir",String.class)).toRealPath());
        String account = "check-" + java.util.UUID.randomUUID();
        db.update("INSERT INTO sys_user(username,password,role) VALUES(?, 'unused', 'STUDENT')", account);
        owner = db.queryForObject("SELECT id FROM sys_user WHERE username=?", Long.class, account);
        asOwner();
    }

    void asOwner() {
        UserContext.setCurrentUserId(owner);
        UserContext.setCurrentUserRole("STUDENT");
    }

    @AfterEach void clear() { UserContext.clear(); }

    HealthMemberDTO member(String name) {
        var dto = new HealthMemberDTO();
        dto.setOwnerUserId(owner);
        dto.setMemberName(name);
        dto.setAllergens("A");
        dto.setDietaryPreference("B");
        return dto;
    }

    @Test void explicitClearAndOmittedFieldMatchStorageForBothProfiles() throws Exception {
        var dto = new HealthProfileDTO();
        dto.setUserId(owner);
        dto.setAllergens("A");
        dto.setDietaryPreference("B");
        dto.setEmergencyContact("C");
        api.saveOrUpdate(dto);
        var edit = json.readValue("""
                {"userId":%d,"allergens":null,"dietaryPreference":"D"}
                """.formatted(owner), HealthProfileDTO.class);
        var result = api.saveOrUpdate(edit).getData();
        var fresh = api.getProfile(owner).getData();
        assertAll(
            () -> assertTrue(fresh.getAllergens()==null || fresh.getAllergens().isBlank()),
            () -> assertEquals("C", result.getEmergencyContact()),
            () -> assertEquals(fresh.getEmergencyContact(), result.getEmergencyContact()),
            () -> assertEquals("D", fresh.getDietaryPreference())
        );
        var original = api.saveMember(member("一")).getData();
        var change = json.readValue("""
                {"ownerUserId":%d,"id":%d,"memberName":"二","allergens":null,"currentMedications":"D"}
                """.formatted(owner, original.getId()), HealthMemberDTO.class);
        var updated = api.saveMember(change).getData();
        var stored = api.listMembers(owner).getData().get(0);
        assertTrue(stored.getAllergens()==null || stored.getAllergens().isBlank());
        assertEquals("B", updated.getDietaryPreference());
        assertEquals("D", stored.getCurrentMedications());
    }

    @Test void adminSummaryContainsOnlyDirectoryFieldsAndChecksOwnerOnEdit() {
        var saved=api.saveMember(member("甲")).getData();
        UserContext.setCurrentUserRole("ADMIN");
        var changed=member("乙");
        changed.setId(saved.getId());
        changed.setOwnerUserId(1L);
        assertNotEquals(200, api.saveMember(changed).getCode());
        assertEquals("甲",api.listMembers(owner).getData().get(0).getMemberName());
        var directory=api.listAllUsersWithProfileSummary().getData();
        var summary = directory.stream().filter(r -> r.id() == owner).findFirst().orElseThrow();
        var row = json.convertValue(summary, java.util.Map.class);
        assertEquals(Set.of("id","username","realName","role","hasProfile","memberCount"),row.keySet());
        assertEquals(1, ((Number)row.get("memberCount")).intValue());
    }

    @Test void concurrentCreatesShareOneRemainingSlot() throws Exception {
        for(int i=0;i<9;i++) assertEquals(200,api.saveMember(member("已有"+i)).getCode());
        var gate = new CyclicBarrier(2);
        var pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> create = () -> {
                asOwner();
                try {
                    gate.await(10,TimeUnit.SECONDS);
                    return api.saveMember(member("新增")).getCode();
                } finally { UserContext.clear(); }
            };
            var left=pool.submit(create);
            var right=pool.submit(create);
            assertEquals(List.of(200,400),java.util.stream.Stream.of(
                    left.get(15,TimeUnit.SECONDS),right.get(15,TimeUnit.SECONDS)).sorted().toList());
            assertEquals(10,api.listMembers(owner).getData().size());
        } finally { pool.shutdownNow(); }
    }
}
