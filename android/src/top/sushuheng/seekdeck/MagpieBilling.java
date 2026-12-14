package top.sushuheng.seekdeck;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.ConnectException;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import org.json.JSONArray;
import org.json.JSONObject;
import static top.sushuheng.seekdeck.Transport.*;

final class MagpieBilling {
    // One bounded ledger read; offset reads are not a consistent snapshot.
    static final int LIMIT = 500, FALLBACK_LIMIT = 100, MAX_OFFSET = 0;
    static long integer(Object value, long min, long max) {
        if (!(value instanceof Number)) return -1;
        double n = ((Number)value).doubleValue();
        return Double.isFinite(n) && n == Math.rint(n) && n >= min && n <= max ? (long)n : -1;
    }
    static boolean validPage(String period, long offset) {
        return validPeriod(period)
            && offset >= 0 && offset <= MAX_OFFSET && offset % LIMIT == 0;
    }
    static boolean validPeriod(String period) {
        if ("today".equals(period) || "7d".equals(period) || "30d".equals(period) || "all".equals(period)) return true;
        if (period == null || period.length() != 22 || !period.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}[.][.][0-9]{4}-[0-9]{2}-[0-9]{2}")) return false;
        try {
            LocalDate from = LocalDate.parse(period.substring(0,10)), to = LocalDate.parse(period.substring(12));
            return from.getYear() >= 2000 && !to.isBefore(from);
        } catch (DateTimeParseException invalid) { return false; }
    }
    static JSONObject unavailable(String reason, JSONArray quotas) {
        return obj("status", "unavailable", "reason", reason, "rows", new JSONArray(), "quotas", "transient".equals(reason) ? quotas : new JSONArray(), "hasMore", false);
    }
    // The v0.1.5560 held-key ledger handler matches reviewed v0.1.6343:
    // https://github.com/yetone/magpie/blob/v0.1.5560/internal/gateway/usage_api.go
    // internal/gateway/usage_api.go forces caller key scope for held keys.
    // /me authenticates the existing key; it doesn't expose the key ID.
    static boolean reviewedGateway(JSONObject body) {
        Object raw = body.opt("version");
        if (!(raw instanceof String)) return false;
        String version = (String)raw;
        if (!version.matches("v?0[.]1[.][0-9]{4}")) return false;
        int build = Integer.parseInt(version.substring(version.length()-4));
        return (build == 5560 || build >= 5988 && build <= 6343) && ownSummaryShape(body);
    }
    private static boolean ownSummaryShape(JSONObject body) {
        return body.opt("readOnly") instanceof Boolean && body.optJSONObject("usage") != null
            && body.optJSONArray("limits") != null;
    }
    static boolean scoped(JSONObject body) {
        if (body.has("full") && !Boolean.FALSE.equals(body.opt("full"))) return false;
        Object limited = body.opt("limited");
        JSONArray held = body.optJSONArray("heldTo");
        if (!(limited instanceof Boolean) || held == null || held.length() == 0 || held.length() > 3) return false;
        Set<String> scopes = new HashSet<>();
        for (int i = 0; i < held.length(); i++) {
            Object s = held.opt(i);
            if (!(s instanceof String) || !((String)s).matches("budget|models|accounts") || !scopes.add((String)s)) return false;
        }
        return ((Boolean)limited) == scopes.contains("budget");
    }
    static JSONArray quotas(JSONObject body, String model) throws Exception {
        JSONObject own = new JSONObject(body.toString());
        own.remove("issuerLimits");
        JSONObject result = Budgets.gatewayLimit(own, model);
        JSONArray raw = result == null ? null : result.optJSONArray("quotas"), out = new JSONArray();
        for (int i = 0; raw != null && i < 16 && i < raw.length(); i++) out.put(raw.get(i));
        return out;
    }

    private static String alias(String period) {
        return "7d".equals(period) ? "week" : "30d".equals(period) ? "month" : period;
    }
    static String gatewayPeriod(String period, JSONObject proof) {
        String version = proof.optString("version");
        if ("today".equals(period) || "v0.1.5560".equals(version) || "0.1.5560".equals(version)) return period;
        JSONObject usage = proof.optJSONObject("usage");
        if (usage == null || summaryWindow(usage, period) != null) return period;
        return summaryWindow(usage, alias(period)) != null ? alias(period) : period;
    }
    private static JSONObject summaryWindow(JSONObject usage, String name) {
        JSONObject value = usage.optJSONObject(name);
        return value != null && integer(value.opt("calls"), 0, 1_000_000_000L) >= 0 ? value : null;
    }
    // Magpie /me returns the authenticated key's own usage even for full keys.
    // It does not provide dated request rows, so nothing here becomes a row.
    // Unrestricted callers would receive the server's ledger. /me returns
    // only fixed windows and no caller ID: never request a cross-key ledger.
    // No budget does not imply no scope: a model/account hold is sufficient.
    static boolean fullCallerCandidate(JSONObject limit) {
        if (!Boolean.FALSE.equals(limit.opt("limited")) || !Boolean.TRUE.equals(limit.opt("full"))) return false;
        for (Iterator<String> keys=limit.keys(); keys.hasNext();) {
            String field=keys.next();
            if (!"limited".equals(field)&&!"full".equals(field)&&!"key".equals(field)) return false;
        }
        return true;
    }

    static JSONObject fallback(JSONObject proof, JSONObject limit, String period, JSONArray quotas) throws Exception {
        JSONObject own = summary(proof, period, quotas);
        if (!"all".equals(period) || !reviewedGateway(proof)
            || !Boolean.FALSE.equals(limit.opt("limited")) || limit.has("heldTo")
            || (limit.has("full") && !(limit.opt("full") instanceof Boolean))
            || proof.getJSONArray("limits").length() != 0) return own;
        JSONObject usage = proof.getJSONObject("usage");
        // fullCaller is explicit on /magpie/limit. Reject contradictory
        // restrictions (including inherited caps and expiry), never infer it.
        boolean full = fullCallerCandidate(limit) && Boolean.FALSE.equals(proof.opt("readOnly"))
            && quotas.length() == 0;
        // A valid own-key aggregate still isn't a request ledger.
        if (usage.has(period)) return full && "available".equals(own.optString("status"))
            ? unavailable("unrestricted", quotas) : own;
        for (String key : new String[]{"today", "7d", "30d"}) {
            if (summaryWindow(usage, key) == null && summaryWindow(usage, alias(key)) == null) return own;
        }
        return unavailable(full ? "unrestricted" : "no-ledger", quotas);
    }

    static JSONObject summary(JSONObject proof, String period, JSONArray quotas) throws Exception {
        if (!ownSummaryShape(proof)) return unavailable("unscoped", quotas);
        JSONObject usage = proof.getJSONObject("usage");
        JSONObject selected = summaryWindow(usage, period);
        if (selected == null) selected = summaryWindow(usage, alias(period));
        long calls = selected == null ? -1 : integer(selected.opt("calls"), 0, 1_000_000_000L);
        if (calls < 0) return unavailable("unscoped", quotas);
        JSONObject clean = obj("calls", calls);
        for (String[] fields : new String[][]{{"input","input"},{"output","output"},{"cache_read","cacheRead"},{"cache_write","cacheWrite"}}) {
            long n = integer(selected.opt(fields[0]), 0, 2_000_000_000_000_000L);
            if (n >= 0) clean.put(fields[1], n);
        }
        long unpriced = integer(selected.opt("unpriced"), 0, calls);
        if (unpriced >= 0) {
            clean.put("unpriced", unpriced);
            Object cost = selected.opt("cost");
            if ((unpriced < calls || calls == 0) && cost instanceof Number) {
                double n = ((Number)cost).doubleValue();
                if (Double.isFinite(n) && n >= 0 && n <= 1_000_000_000) clean.put("costUsd", n);
            }
        }
        return obj("status","available","rows",new JSONArray(),"quotas",quotas,"hasMore",false,"summary",clean);
    }

    static JSONObject page(JSONObject body, String period, long offset, JSONArray quotas) throws Exception {
        return page(body,period,offset,quotas,period);
    }
    static JSONObject page(JSONObject body, String period, long offset, JSONArray quotas, String wirePeriod) throws Exception {
        return page(body,period,offset,quotas,wirePeriod,LIMIT);
    }
    static JSONObject page(JSONObject body, String period, long offset, JSONArray quotas, String wirePeriod, int requestedLimit) throws Exception {
        if (!period.equals(wirePeriod) && !alias(period).equals(wirePeriod)) return unavailable("unavailable", quotas);
        long total = integer(body.opt("total"), 0, 1_000_000_000);
        if (total < 0 || !wirePeriod.equals(body.opt("period")) || offset != 0 || integer(body.opt("offset"), 0, MAX_OFFSET) != 0) return unavailable("unavailable", quotas);
        JSONArray raw = body.optJSONArray("rows"), rows = new JSONArray();
        if (raw == null && body.has("rows") && JSONObject.NULL.equals(body.opt("rows")) && total <= offset) raw = new JSONArray();
        if (raw == null || raw.length() != Math.min(requestedLimit, total)) return unavailable("unavailable", quotas);
        String owner = null;
        JSONArray keys = body.optJSONArray("callerKeys");
        if (!body.isNull("callerKeys") && keys == null) return unavailable("unscoped", quotas);
        if (keys != null) {
            if (keys.length() > 1) return unavailable("unscoped", quotas);
            if (keys.length() == 1) {
                JSONObject group = keys.optJSONObject(0);
                owner = ownerID(group == null ? null : group.opt("callerKeyId"));
                if (owner == null) return unavailable("unscoped", quotas);
            }
        }
        for (int i = 0; i < raw.length(); i++) {
            JSONObject row = raw.optJSONObject(i);
            String id = ownerID(row == null ? null : row.opt("callerKeyId"));
            if (id == null || (owner != null && !owner.equals(id)))
                return unavailable("unscoped", quotas);
            owner = id;
            JSONObject sanitized = row(row);
            if (sanitized != null) rows.put(sanitized);
        }
        return obj("status", "available", "rows", rows, "quotas", quotas,
            "hasMore", raw.length() < total, "total", total, "partial", rows.length() < total);
    }
    static String ownerID(Object value) {
        if (!(value instanceof String)) return null;
        String id = (String)value;
        return !id.equals("none") && id.matches("[A-Za-z0-9_-]{1,100}") ? id : null;
    }
    static JSONObject row(JSONObject raw) throws Exception {
        if (!(raw.opt("model") instanceof String) || !(raw.opt("t") instanceof String)) return null;
        String model = raw.getString("model"), time = raw.getString("t");
        if (model.length() > 128 || model.contains("..") || model.contains("://")
            || !model.matches("[A-Za-z0-9][A-Za-z0-9_.:+-]*(/[A-Za-z0-9][A-Za-z0-9_.:+-]*)*")
            || time.length() > 40 || !time.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\\.[0-9]{1,9})?(Z|[+-][0-9]{2}:[0-9]{2})")) return null;
        try { OffsetDateTime.parse(time); } catch (Exception invalid) { return null; }
        JSONObject out = obj("day", time.substring(0, 10), "model", model);
        for (String[] m : new String[][]{{"in","input"},{"out","output"},{"cache_read","cacheRead"},{"cache_write","cacheWrite"}}) {
            if (m[1].startsWith("cache") && Boolean.TRUE.equals(raw.opt("cache_unknown"))) continue;
            long number = integer(raw.opt(m[0]), 0, 1_000_000_000_000L);
            if (number >= 0) out.put(m[1], number);
        }
        Object cost = raw.opt("cost");
        if (Boolean.TRUE.equals(raw.opt("priced")) && cost instanceof Number) {
            double n = ((Number)cost).doubleValue();
            if (Double.isFinite(n) && n >= 0 && n <= 1_000_000_000) out.put("costUsd", n);
        }
        long status = integer(raw.opt("status"), 100, 599);
        if (status >= 0) out.put("status", status);
        return out;
    }
    private static final class ReadFailure extends Exception {
        final String reason;
        ReadFailure(String reason) { this.reason = reason; }
    }
    private static final class ResponseTooLarge extends Exception {}
    private static byte[] boundedLedger(InputStream stream, int max) throws Exception {
        try (InputStream in = stream; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            int count;
            while ((count = in.read(buffer)) != -1) {
                if (out.size() + count > max) throw new ResponseTooLarge();
                out.write(buffer, 0, count);
            }
            return out.toByteArray();
        }
    }
    private static JSONObject fetch(String url, String key) throws Exception {
        return fetch(url, key, 750000);
    }
    private static JSONObject fetch(String url, String key, int responseLimit) throws Exception {
        HttpURLConnection h = http(url, "GET");
        h.setConnectTimeout(8000); h.setReadTimeout(12000);
        h.setRequestProperty("Accept", "application/json");
        h.setRequestProperty("User-Agent", "ShuHengChat");
        auth(h, key, false);
        try {
            int code = h.getResponseCode();
            if (code == 404) throw new ReadFailure("unscoped");
            if (code == 401 || code == 403) throw new ReadFailure("forbidden");
            if (code == 429 || code == 500 || code == 502 || code == 503 || code == 504) throw new ReadFailure("transient");
            if (code != 200) throw new ReadFailure("unavailable");
            return new JSONObject(new String((responseLimit == 750000 ? limited(h.getInputStream(), responseLimit) : boundedLedger(h.getInputStream(), responseLimit)), StandardCharsets.UTF_8));
        } finally { h.disconnect(); }
    }
    static JSONObject read(Vault vault, JSONObject args, long expectedRevision) {
        final String period = args.optString("period");
        final long offset = args.has("offset") ? integer(args.opt("offset"), 0, MAX_OFFSET) : 0;
        if (!validPage(period, offset)) return unavailable("unavailable", new JSONArray());
        final JSONObject cfg;
        final String key;
        final long revision;
        try {
            synchronized (vault) {
                revision = vault.magpieRevision();
                if (revision != expectedRevision) return unavailable("unavailable", new JSONArray());
                key = vault.secret("magpie");
                if (key.isEmpty()) return unavailable("no-key", new JSONArray());
                cfg = vault.config("magpie");
                if (!"magpie".equals(cfg.opt("kind"))) return unavailable("no-key", new JSONArray());
            }
        } catch (Exception e) { return unavailable("unavailable", new JSONArray()); }
        String model = args.optString("modelId");
        if (model.length() > 128 || !model.matches("[A-Za-z0-9_.:/@+-]*")) model = "";
        JSONObject result = read(vault, cfg, key, revision, period, offset, model);
        // Run for both success and failures returned with any already fetched quota.
        return current(vault, cfg, key, revision) ? result : unavailable("unavailable", new JSONArray());
    }
    private static boolean current(Vault vault, JSONObject cfg, String key, long revision) {
        try {
            synchronized(vault) {
                return revision == vault.magpieRevision() && key.equals(vault.secret("magpie"))
                    && cfg.getString("base").equals(vault.config("magpie").optString("base"));
            }
        } catch (Exception e) { return false; }
    }
    private static JSONObject read(Vault vault, JSONObject cfg, String key, long revision,
                                   String period, long offset, String model) {
        JSONArray quotas = new JSONArray();
        try {
            JSONObject ownLimit = fetch(route(cfg, "magpie/limit"), key);
            quotas = quotas(ownLimit, model);
            if (!current(vault, cfg, key, revision)) return unavailable("unavailable", new JSONArray());
            JSONObject proof = fetch(route(cfg, "magpie/me"), key);
            if (!current(vault, cfg, key, revision)) return unavailable("unavailable", new JSONArray());
            if (!scoped(ownLimit) || !reviewedGateway(proof)) return offset == 0 ? fallback(proof, ownLimit, period, quotas) : unavailable("unscoped", quotas);
            String wirePeriod = gatewayPeriod(period, proof);
            String ledgerURL = route(cfg, "magpie/usage/requests") + "?period=" + wirePeriod + "&offset=0&limit=";
            int count = LIMIT;
            JSONObject ledger;
            try { ledger = fetch(ledgerURL + count, key, 4000000); }
            catch (ResponseTooLarge e) {
                // Retry a smaller first page, not a continuation of the oversized response.
                if (!current(vault, cfg, key, revision)) return unavailable("unavailable", new JSONArray());
                count = FALLBACK_LIMIT;
                ledger = fetch(ledgerURL + count, key, 4000000);
            }
            if (!current(vault, cfg, key, revision)) return unavailable("unavailable", new JSONArray());
            JSONObject checked = fetch(route(cfg, "magpie/limit"), key);
            if (!scoped(checked)) return unavailable("unscoped", quotas);
            return page(ledger, period, offset, quotas(checked, model), wirePeriod, count);
        } catch (ReadFailure e) { return unavailable(e.reason, quotas); }
          catch (SocketTimeoutException | UnknownHostException | ConnectException e) { return unavailable("transient", quotas); }
          catch (Exception e) { return unavailable("unavailable", quotas); }
    }
}
