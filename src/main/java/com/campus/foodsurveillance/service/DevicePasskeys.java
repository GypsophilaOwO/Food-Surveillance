package com.campus.foodsurveillance.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.yubico.webauthn.*;
import com.yubico.webauthn.data.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;

/** WebAuthn ceremonies. Only the server determines origin, RP, user and operation. */
@Component
@ConditionalOnProperty(name="food.public-site", havingValue="true")
public class DevicePasskeys {
    static final String OWNER = "admin";
    static final String LOGIN = "login";
    static final String ENROLL = "enroll";
    static final String ACTIVATE = "activate";
    static final String CONFIRM = "confirm";
    private static final Duration TTL = Duration.ofMinutes(2);
    private static final String PREFIX = "owner:webauthn:";
    private final String origin;
    private final RelyingPartyIdentity identity;
    private final StringRedisTemplate redis;
    private final ObjectMapper json;

    public DevicePasskeys(@Value("${food.passkey.origin:https://web.gypsophilaowo.cn}") String origin,
                          StringRedisTemplate redis, ObjectMapper json) {
        if (!Set.of("https://web.gypsophilaowo.cn", "http://localhost:19252").contains(origin))
            throw new IllegalStateException("站主通行密钥来源未配置");
        this.origin = origin;
        this.redis = redis;
        this.json = json;
        this.identity = RelyingPartyIdentity.builder().id(URI.create(origin).getHost()).name("FoodSurveillance").build();
    }

    public record Request(String requestId, JsonNode publicKey) {}
    public record Proof(String requestId, JsonNode credential) {}
    record Key(byte[] id, byte[] cose, long count) {}
    record Pending(String purpose, String binding, long generation, String options, Key candidate) {}
    public static final class Denied extends RuntimeException {
        Denied(String reason) { super(reason); }
    }
    static void require(boolean ok) {
        if (!ok) throw new Denied("验证未通过或请求已失效，请重试");
    }
    static void checkDevice(boolean verified, boolean eligible, boolean backedUp) {
        require(verified);
        if (eligible || backedUp) throw new Denied("请使用仅保存在本机的 Windows Hello 或支持 PIN 的硬件安全密钥，本站不接受可同步的通行密钥");
    }

    public void checkOrigin(String source) {
        require(origin.equals(source));
    }

    /** Snapshot under the owner's lock. Pending enrollment credentials are never a login repository. */
    private record Devices(ByteArray handle, List<Key> keys) implements CredentialRepository {
        @Override public Set<PublicKeyCredentialDescriptor> getCredentialIdsForUsername(String name) {
            if (!OWNER.equals(name)) return Set.of();
            return keys.stream().map(k -> PublicKeyCredentialDescriptor.builder().id(new ByteArray(k.id())).build())
                    .collect(Collectors.toSet());
        }
        @Override public Optional<ByteArray> getUserHandleForUsername(String name) {
            return OWNER.equals(name) ? Optional.of(handle) : Optional.empty();
        }
        @Override public Optional<String> getUsernameForUserHandle(ByteArray user) {
            return handle.equals(user) ? Optional.of(OWNER) : Optional.empty();
        }
        @Override public Optional<RegisteredCredential> lookup(ByteArray id, ByteArray user) {
            if (!handle.equals(user)) return Optional.empty();
            return keys.stream().filter(k -> Arrays.equals(k.id(),id.getBytes())).findFirst()
                    .map(k -> RegisteredCredential.builder().credentialId(id).userHandle(handle)
                            .publicKeyCose(new ByteArray(k.cose())).signatureCount(k.count())
                            .backupEligible(false).backupState(false).build());
        }
        @Override public Set<RegisteredCredential> lookupAll(ByteArray id) {
            return lookup(id,handle).stream().collect(Collectors.toSet());
        }
    }

    private RelyingParty party(byte[] handle, List<Key> keys) {
        return RelyingParty.builder().identity(identity).credentialRepository(new Devices(new ByteArray(handle),keys))
                .preferredPubkeyParams(List.of(PublicKeyCredentialParameters.ES256, PublicKeyCredentialParameters.RS256,
                        PublicKeyCredentialParameters.EdDSA))
                .origins(Set.of(origin)).allowOriginPort(false).allowOriginSubdomain(false)
                .validateSignatureCounter(true).build();
    }

    private Request save(Pending pending, String options) throws Exception {
        String id = UUID.randomUUID().toString();
        var publicKey = json.readTree(options).required("publicKey");
        redis.opsForValue().set(PREFIX + id,json.writeValueAsString(pending),TTL);
        return new Request(id,publicKey);
    }

    Pending consume(Proof proof) throws Exception {
        require(proof != null && proof.requestId() != null && proof.requestId().matches("[0-9a-f-]{36}"));
        // GETDEL before parsing any response. Even a malformed assertion consumes its challenge.
        String saved = redis.opsForValue().getAndDelete(PREFIX + proof.requestId());
        require(saved != null && proof.credential() != null && proof.credential().isObject()
                && proof.credential().toString().length() < 65536);
        var payload = proof.credential().path("response").path("clientDataJSON");
        require(payload.isTextual());
        JsonNode client = json.readTree(Base64.getUrlDecoder().decode(payload.textValue()));
        require(!client.path("crossOrigin").asBoolean(false) && !client.has("topOrigin"));
        return json.readValue(saved,Pending.class);
    }

    Request registration(byte[] handle, List<Key> keys, long generation) throws Exception {
        var options = party(handle,keys).startRegistration(StartRegistrationOptions.builder()
                .user(UserIdentity.builder().name(OWNER).displayName("FoodSurveillance 站主").id(new ByteArray(handle)).build())
                .authenticatorSelection(AuthenticatorSelectionCriteria.builder()
                        .residentKey(ResidentKeyRequirement.REQUIRED)
                        .userVerification(UserVerificationRequirement.REQUIRED).build())
                .timeout(TTL.toMillis()).build());
        return save(new Pending(ENROLL,"",generation,options.toJson(),null),options.toCredentialsCreateJson());
    }

    Key verifyRegistration(byte[] handle,List<Key> keys,Pending pending,Proof proof) throws Exception {
        require(ENROLL.equals(pending.purpose()));
        var result = party(handle,keys).finishRegistration(FinishRegistrationOptions.builder()
                .request(PublicKeyCredentialCreationOptions.fromJson(pending.options()))
                .response(PublicKeyCredential.parseRegistrationResponseJson(proof.credential().toString())).build());
        checkDevice(result.isUserVerified(),result.isBackupEligible(),result.isBackedUp());
        byte[] id = result.getKeyId().getId().getBytes();
        require(id.length > 0 && id.length <= 1023);
        return new Key(id,result.getPublicKeyCose().getBytes(),result.getSignatureCount());
    }

    Request assertion(byte[] handle,String purpose,String binding,long generation,Key candidate) throws Exception {
        // Discoverable login does not disclose the enrolled identifiers to the public.
        var builder = StartAssertionOptions.builder().userVerification(UserVerificationRequirement.REQUIRED)
                .timeout(TTL.toMillis());
        if (candidate != null) builder.username(OWNER);
        var options = party(handle,candidate == null ? List.of() : List.of(candidate)).startAssertion(builder.build());
        return save(new Pending(purpose,binding,generation,options.toJson(),candidate),options.toCredentialsGetJson());
    }

    Key verify(byte[] handle,List<Key> keys,Pending pending,Proof proof) throws Exception {
        var response = PublicKeyCredential.parseAssertionResponseJson(proof.credential().toString());
        var returnedHandle = response.getResponse().getUserHandle();
        // allowCredentials can omit the handle only during scoped proof of a new key.
        require(returnedHandle.map(new ByteArray(handle)::equals).orElse(ACTIVATE.equals(pending.purpose())));
        var result = party(handle,keys).finishAssertion(FinishAssertionOptions.builder()
                .request(AssertionRequest.fromJson(pending.options())).response(response).build());
        require(result.isSuccess() && result.isSignatureCounterValid() && OWNER.equals(result.getUsername()));
        checkDevice(result.isUserVerified(), result.isBackupEligible(), result.isBackedUp());
        return new Key(result.getCredential().getCredentialId().getBytes(),
                result.getCredential().getPublicKeyCose().getBytes(),result.getSignatureCount());
    }
}
