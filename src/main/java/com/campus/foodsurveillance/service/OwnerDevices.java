package com.campus.foodsurveillance.service;

import com.campus.foodsurveillance.mapper.UserMapper;
import com.campus.foodsurveillance.model.User;
import com.campus.foodsurveillance.util.JwtUtil;
import com.campus.foodsurveillance.vo.LoginVO;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

import static com.campus.foodsurveillance.service.DevicePasskeys.*;

/** A local grant permits one enrollment, never a session. Commit changes only after proof of possession. */
@Service
@RequiredArgsConstructor
@ConditionalOnProperty(name="food.public-site", havingValue="true")
public class OwnerDevices {
    private final DevicePasskeys web;
    private final SiteAccounts accounts;
    private final UserMapper users;
    private final JdbcTemplate db;

    private record Owner(User user, long version, byte[] handle) {}

    private Owner lock() {
        require(Long.valueOf(1).equals(users.lockAccount(1L)));
        var access = accounts.lockedAccess(1);
        var user = users.selectById(1L);
        require(!access.suspended() && user != null && OWNER.equals(user.getUsername()) && "ADMIN".equals(user.getRole()));
        user.setPassword(null);
        return new Owner(user,access.version(),handle());
    }

    private byte[] handle() {
        return db.queryForObject("SELECT user_handle FROM site_owner_binding WHERE user_id=1",byte[].class);
    }

    private List<Key> active() {
        return db.query("SELECT credential_id,public_key,sign_count FROM site_owner_device WHERE user_id=1 FOR UPDATE",
                (rs,n) -> new Key(rs.getBytes(1),rs.getBytes(2),rs.getLong(3)));
    }

    public Request start() throws Exception {
        var owner = users.siteAccess(1L);
        require(owner != null && !owner.suspended());
        return web.assertion(handle(),LOGIN,"",owner.version(),null);
    }

    @Transactional(rollbackFor=Exception.class)
    public Request enroll(String permit) throws Exception {
        require(permit != null && permit.matches("[a-f0-9]{32}"));
        var owner = lock();
        require(db.update("""
                UPDATE site_owner_binding SET permit_hash=NULL WHERE user_id=1
                AND valid_until>CURRENT_TIMESTAMP AND permit_hash=?
                """, JwtUtil.sha256Hex(permit)) == 1);
        long generation = db.queryForObject("SELECT generation FROM site_owner_binding WHERE user_id=1",Long.class);
        return web.registration(owner.handle(),active(),generation);
    }

    private boolean replacing(long generation) {
        var mode = db.queryForList("""
                SELECT replace_all FROM site_owner_binding WHERE user_id=1 AND generation=?
                AND permit_hash IS NULL AND valid_until>CURRENT_TIMESTAMP FOR UPDATE
                """, Boolean.class, generation);
        require(mode.size()==1);
        return mode.get(0);
    }

    @Transactional(rollbackFor=Exception.class)
    public Request prove(Proof proof) throws Exception {
        var pending = web.consume(proof);
        require(ENROLL.equals(pending.purpose()));
        var owner = lock();
        replacing(pending.generation());
        Key key = web.verifyRegistration(owner.handle(),active(),pending,proof);
        // Candidate lives only for the challenge lifetime and is not in the login repository yet.
        return web.assertion(owner.handle(),ACTIVATE,"",pending.generation(),key);
    }

    @Transactional(rollbackFor=Exception.class)
    public LoginVO finish(Proof proof) throws Exception {
        var pending = web.consume(proof);
        require(LOGIN.equals(pending.purpose()) || ACTIVATE.equals(pending.purpose()));
        var owner = lock();
        if (ACTIVATE.equals(pending.purpose())) {
            boolean reset = replacing(pending.generation());
            var key = web.verify(owner.handle(),List.of(pending.candidate()),pending,proof);
            var devices = active();
            require(devices.stream().noneMatch(k -> java.util.Arrays.equals(k.id(),key.id())));
            if (reset) db.update("DELETE FROM site_owner_device WHERE user_id=1");
            db.update("INSERT INTO site_owner_device(user_id,credential_id,public_key,sign_count) VALUES(1,?,?,?)",
                    key.id(),key.cose(),key.count());
            require(db.update("""
                    UPDATE site_owner_binding SET valid_until=NULL,replace_all=FALSE,generation=generation+1
                    WHERE user_id=1 AND generation=? AND valid_until>CURRENT_TIMESTAMP
                    """,pending.generation())==1);
            accounts.record(reset ? SiteAccounts.Action.KEY_RECOVERY : SiteAccounts.Action.KEY_BOUND,1L);
        } else {
            require(owner.version()==pending.generation());
            authenticate(owner,pending,proof);
        }
        return new LoginVO(accounts.ownerSession(owner.user(),owner.version()),owner.user());
    }

    private void authenticate(Owner owner, Pending pending, Proof proof) throws Exception {
        var key = web.verify(owner.handle(),active(),pending,proof);
        db.update("UPDATE site_owner_device SET sign_count=?,last_used_at=NOW(3) WHERE credential_id=? AND user_id=1",
                key.count(),key.id());
    }

    public Request confirmRequest(String digest,long version) throws Exception {
        return web.assertion(handle(),CONFIRM,digest,version,null);
    }

    @Transactional(rollbackFor=Exception.class)
    public void confirm(Proof proof,String digest,long version) throws Exception {
        var pending = web.consume(proof);
        require(CONFIRM.equals(pending.purpose()) && pending.binding().equals(digest) && pending.generation()==version);
        var owner = lock();
        require(owner.version()==version);
        authenticate(owner,pending,proof);
    }
}
