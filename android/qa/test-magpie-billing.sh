#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
jdk="${JAVA_HOME:-$HOME/ipa-development/AndroidToolchain/jdk}"
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
src="$work/top/sushuheng/seekdeck"
mkdir -p "$src"
curl -fsSL --max-time 15 https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar -o "$work/json.jar"
cat > "$src/Transport.java" <<'JAVA'
package top.sushuheng.seekdeck;
import java.io.*;
import java.net.*;
import java.util.*;
import java.nio.charset.StandardCharsets;
import org.json.*;
class Transport {
    static final List<String> requests = new ArrayList<>();
    static final Deque<FakeConnection> responses = new ArrayDeque<>();
    static JSONObject obj(Object... a) {
        JSONObject out = new JSONObject();
        for (int i=0;i<a.length;i+=2) out.put((String)a[i],a[i+1]);
        return out;
    }
    static String route(JSONObject cfg,String tail){ return cfg.getString("base")+"/v1/"+tail; }
    static HttpURLConnection http(String url,String method) {
        if (!"GET".equals(method) || !url.startsWith("https://mock.invalid/v1/magpie/")) throw new AssertionError();
        requests.add(url);return responses.remove();
    }
    static void auth(HttpURLConnection h,String key,boolean other) {
        if (other || !"test-only-key".equals(key)) throw new AssertionError();
    }
    static byte[] limited(InputStream s,int max)throws Exception {
        byte[] bytes=new byte[s.available()];
        int count=s.read(bytes);
        if(count>max || count!=bytes.length)throw new IOException();
        return bytes;
    }
    static class FakeConnection extends HttpURLConnection {
        final String response; boolean disconnected=false; Runnable onResponse=()->{};
        FakeConnection(int code,String body) throws Exception {super(new URL("https://mock.invalid")); responseCode=code; response=body;}
        public int getResponseCode(){onResponse.run();return responseCode;}
        public InputStream getInputStream(){return new ByteArrayInputStream(response.getBytes(StandardCharsets.UTF_8));}
        public void disconnect(){disconnected=true;}
        public boolean usingProxy(){return false;}
        public void connect(){}
    }
}
JAVA
cat > "$src/Vault.java" <<'JAVA'
package top.sushuheng.seekdeck;
import org.json.*;
class Vault {
    static final String OFFICIAL="https://api.deepseek.com";
    long revision;
    String key="test-only-key",base="https://mock.invalid";
    synchronized long magpieRevision(){return revision;}
    String secret(String id){if(!id.equals("magpie"))throw new AssertionError();return key;}
    JSONObject config(String id){if(!id.equals("magpie"))throw new AssertionError();return Transport.obj("base",base,"kind","magpie");}
}
JAVA
cat > "$src/Test.java" <<'JAVA'
package top.sushuheng.seekdeck;
import org.json.*;
import static top.sushuheng.seekdeck.Transport.*;
public class Test {
    static void check(boolean b) { if (!b) throw new AssertionError(); }
    static JSONArray a(Object... x){return new JSONArray(x);}
    static JSONObject ledger(Object... rows){return obj("period","today","offset",0,"total",rows.length,"rows",a(rows));}
    static JSONObject request(JSONObject args, int http, JSONObject limit, JSONObject ledger) throws Exception {
        return request(args,http,limit,ledger,ledger==null?"v0.1.6344":"v0.1.5988",obj("week",obj("calls",0),"month",obj("calls",0)));
    }
    static JSONObject request(JSONObject args, int http, JSONObject limit, JSONObject ledger, String version, JSONObject usage) throws Exception {
        requests.clear(); responses.clear();
        FakeConnection first=new FakeConnection(http,limit.toString());
        responses.add(first);
        FakeConnection me = http!=200 ? null : new FakeConnection(200,
            obj("version",version,"readOnly",false,"usage",usage,"limits",a()).toString());
        if(me!=null)responses.add(me);
        FakeConnection second=ledger==null?null:new FakeConnection(200,ledger.toString());
        FakeConnection last=ledger==null?null:new FakeConnection(200,limit.toString());
        if(second!=null){responses.add(second);responses.add(last);}
        JSONObject result=MagpieBilling.read(new Vault(),args,0);
        check(requests.size()==(ledger!=null?4:http==200?2:1)&&first.disconnected&&(me==null||me.disconnected)
            &&(second==null||second.disconnected&&last.disconnected));
        return result;
    }
    public static void main(String[] args)throws Exception {
        JSONObject q=obj("period","today","offset",0,"callerKey","shouldNotRead");
        JSONObject full=obj("key","display-only","limited",false,"full",true);
        check(MagpieBilling.read(new Vault(),obj("period","bogus"),0).getString("reason").equals("unavailable"));
        check(MagpieBilling.read(new Vault(),obj("period","today","offset",true),0).getString("reason").equals("unavailable"));
        check(request(q,200,full,null).getString("reason").equals("unscoped"));
        requests.clear(); responses.clear();
        JSONObject totals=obj("calls",9,"input",12,"output",3,"cache_read",5,"cache_write",0,"unpriced",2,"cost",0.012,
                              "secret","NOT_ALLOWED");
        JSONObject proof=obj("version","0.1.6343","readOnly",false,"usage",obj("week",totals),"limits",a(),"name","PRIVATE");
        responses.add(new FakeConnection(200,full.toString()));
        responses.add(new FakeConnection(200,proof.toString()));
        JSONObject safe=MagpieBilling.read(new Vault(),obj("period","7d","offset",0),0);
        check(requests.size()==2&&requests.get(1).endsWith("/magpie/me"));
        check(safe.getJSONArray("rows").length()==0&&safe.getJSONObject("summary").getLong("calls")==9);
        check(!safe.toString().contains("NOT_ALLOWED")&&!safe.toString().contains("PRIVATE"));
        check(safe.getJSONObject("summary").getDouble("costUsd")==0.012);
        proof.put("version","0.1.6344");
        check(!MagpieBilling.reviewedGateway(proof)&&"available".equals(MagpieBilling.summary(proof,"7d",a()).getString("status")));
        totals.put("unpriced",9);
        check(!MagpieBilling.summary(proof,"7d",a()).getJSONObject("summary").has("costUsd"));

        check(request(q,302,obj("location","https://evil.invalid"),null).getString("reason").equals("unavailable"));
        check(request(q,401,full,null).getString("reason").equals("forbidden"));
        JSONObject held=obj("limited",true,"heldTo",a("budget"),"limits",a(obj("tokenLimit",100,"tokensLeft",70,"period","day")),
                            "issuerLimits",a(obj("tokenLimit",9999,"tokensLeft",4321,"period","day")));
        check(request(q,200,held,null).getString("reason").equals("unscoped"));
        check(requests.get(1).equals("https://mock.invalid/v1/magpie/me"));
        JSONObject row=obj("t","2026-12-11T09:53:35.123456Z","model","codex/gpt-5.4","callerKeyId","OWN123",
                            "status",200,"in",123,"out",8,"cache_read",50,"cache_write",0,"cost",0.015,"priced",true,
                            "callerKeyName","PRIVATE","providerAccount","MAIL","archive","https://private","rid","REQ","err","SECRET");
        JSONObject windows=obj("today",totals,"7d",totals,"30d",totals);
        JSONObject noLedger=request(obj("period","all"),200,full,null,"v0.1.5560",windows);
        check(requests.size()==2&&noLedger.getString("reason").equals("unrestricted"));
        for(JSONObject other:new JSONObject[]{obj("limited",false),obj("limited",false,"full",false),
                obj("limited",false,"full",true,"expires","future"), obj("limited",false,"full",true,"issuerLimits",a(totals))})
            check(request(obj("period","all"),200,other,null,"v0.1.5560",windows).getString("reason").equals("no-ledger"));
        check(MagpieBilling.fallback(obj("version","v0.1.5560","readOnly",true,"usage",windows,"limits",a()),
                full,"all",a()).getString("reason").equals("no-ledger"));
        check(request(obj("period","all"),200,full,null,"dev",windows).getString("reason").equals("unscoped"));
        JSONObject allSummary=windows.put("all",totals);
        check(request(obj("period","all"),200,full,null,"v0.1.5560",allSummary).getString("reason").equals("unrestricted"));
        check(request(obj("period","all"),200,obj("limited",false),null,"v0.1.5560",allSummary).getString("status").equals("available"));
        JSONObject malformedAll=new JSONObject(allSummary.toString()).put("all",obj("calls",-1));
        check(request(obj("period","all"),200,full,null,"v0.1.5560",malformedAll).getString("reason").equals("unscoped"));
        check(request(obj("period","2026-12-07..2026-12-12"),200,full,null,"v0.1.5560",allSummary).getString("reason").equals("unscoped"));
        JSONObject noBudget=request(obj("period","all"),200,obj("limited",false,"heldTo",a("models")),ledger(row).put("period","all"));
        check(requests.size()==4&&noBudget.getJSONArray("rows").length()==1&&noBudget.getString("status").equals("available"));
        JSONObject unknown=new JSONObject(row.toString()).put("priced",false).put("cache_unknown",true);
        JSONObject malformed=new JSONObject(row.toString()).put("model","https://private.example");
        JSONObject out=request(q,200,held,ledger(row,unknown,malformed));
        check(requests.get(2).equals("https://mock.invalid/v1/magpie/usage/requests?period=today&offset=0&limit=500"));
        JSONObject week=request(obj("period","7d"),200,held,ledger(row).put("period","week"));
        check(week.getString("status").equals("available")&&requests.get(2).contains("period=week&"));
        JSONObject month=request(obj("period","30d"),200,held,ledger(row).put("period","month"));
        check(month.getString("status").equals("available")&&requests.get(2).contains("period=month&"));
        JSONObject legacyUsage=obj("today",obj("calls",0),"7d",totals,"30d",obj("calls",0));
        JSONObject legacy=obj("version","v0.1.5560","readOnly",false,"usage",legacyUsage,"limits",a());
        check(MagpieBilling.reviewedGateway(legacy));
        check(!MagpieBilling.reviewedGateway(new JSONObject(legacy.toString()).put("version","v0.1.5561")));
        check(!MagpieBilling.reviewedGateway(new JSONObject(legacy.toString()).put("version","v0.1.5559")));
        check(MagpieBilling.summary(legacy,"7d",a()).getJSONObject("summary").getLong("calls")==9);
        check(MagpieBilling.summary(legacy,"30d",a()).getJSONObject("summary").getLong("calls")==0);
        for(String period : new String[]{"7d","30d"}) {
            JSONObject history=request(obj("period",period),200,held,ledger(row).put("period",period),"v0.1.5560",legacyUsage);
            check(history.getString("status").equals("available")&&history.getJSONArray("rows").length()==1);
            check(requests.get(2).contains("period="+period+"&"));
            JSONObject empty=request(obj("period",period),200,held,ledger().put("period",period),"v0.1.5560",legacyUsage);
            check(empty.getString("status").equals("available")&&empty.getJSONArray("rows").length()==0);
        }
        JSONObject missingRows = obj("period","7d","offset",0,"total",0);
        check(MagpieBilling.page(missingRows,"7d",0,a()).getString("status").equals("unavailable"));
        missingRows.put("rows",JSONObject.NULL);
        check(MagpieBilling.page(missingRows,"7d",0,a()).getString("status").equals("available"));
        JSONObject malformedPreferred = obj("readOnly",false,"limits",a(),"usage",obj("7d",obj(),"week",totals));
        check(MagpieBilling.summary(malformedPreferred,"7d",a()).getJSONObject("summary").getLong("calls")==9);
        check(MagpieBilling.gatewayPeriod("7d",malformedPreferred).equals("week"));
        JSONObject wrongPeriod=request(obj("period","7d"),200,held,ledger(row).put("period","30d"),"v0.1.5560",legacyUsage);
        check(wrongPeriod.getString("status").equals("unavailable"));
        JSONObject keySummary=request(obj("period","30d"),200,full,null,"v0.1.5560",legacyUsage);
        check(requests.size()==2&&keySummary.getJSONObject("summary").getLong("calls")==0);
        check(out.getString("status").equals("available")&&out.getBoolean("partial")&&!out.getBoolean("hasMore"));
        check(MagpieBilling.unavailable("forbidden",out.getJSONArray("quotas")).getJSONArray("quotas").length()==0);
        check(MagpieBilling.unavailable("unscoped",out.getJSONArray("quotas")).getJSONArray("quotas").length()==0);
        check(out.getJSONArray("quotas").length()==1&&out.getJSONArray("quotas").getJSONObject(0).getLong("limit")==100);
        JSONArray rows=out.getJSONArray("rows");check(rows.length()==2);
        check(rows.getJSONObject(0).length()==8&&rows.getJSONObject(0).getDouble("costUsd")==0.015);
        check(!rows.getJSONObject(1).has("costUsd")&&!rows.getJSONObject(1).has("cacheRead"));
        check(!out.toString().matches(".*(?:MAIL|PRIVATE|REQ|SECRET|OWN123|https://private).*"));
        JSONObject wrong=new JSONObject(row.toString()).put("callerKeyId","OTHER");
        check(request(q,200,held,ledger(row,wrong)).getString("reason").equals("unscoped"));
        check(request(q,200,held,ledger(row).put("callerKeys",a(obj("callerKeyId","OWN123"),obj("callerKeyId","OTHER")))).getJSONArray("rows").length()==0);
        Object[] pageRows=new Object[500];
        java.util.Arrays.fill(pageRows,row);
        pageRows[499]=malformed;
        JSONObject page=MagpieBilling.page(obj("period","today","offset",0,"total",501,"rows",a(pageRows)),"today",0,a());
        check(page.getBoolean("hasMore")&&!page.has("nextOffset")&&page.getBoolean("partial"));
        page=MagpieBilling.page(obj("period","today","offset",975,"total",1010,"rows",a(pageRows)),"today",975,a());
        check(page.getString("status").equals("unavailable"));
        requests.clear();responses.clear();
        responses.add(new FakeConnection(200,held.toString()));
        responses.add(new FakeConnection(200,obj("version","v0.1.5560","readOnly",false,"usage",obj(),"limits",a()).toString()));
        responses.add(new FakeConnection(200,new String(new char[4_000_001])));
        responses.add(new FakeConnection(200,obj("period","today","offset",0,"total",501,
            "rows",a(java.util.Arrays.copyOf(pageRows,100))).toString()));
        responses.add(new FakeConnection(200,held.toString()));
        JSONObject reduced=MagpieBilling.read(new Vault(),q,0);
        check(reduced.getJSONArray("rows").length()==100&&reduced.getBoolean("partial")&&!reduced.has("nextOffset"));
        check(requests.get(2).endsWith("&offset=0&limit=500")&&requests.get(3).endsWith("&offset=0&limit=100"));
        // Mutation DURING the last request must suppress both successful rows
        // and earlier quotas retained by final request failures. Third case is ABA.
        for(int mode=0;mode<3;mode++){
            final Vault vault=new Vault(); final int kind=mode;
            requests.clear();responses.clear();
            responses.add(new FakeConnection(200,held.toString()));
            responses.add(new FakeConnection(200,obj("version","v0.1.5988","readOnly",false,"usage",obj(),"limits",a()).toString()));
            responses.add(new FakeConnection(200,ledger(row).toString()));
            FakeConnection finalCheck=new FakeConnection(mode==1?403:200,held.toString());
            finalCheck.onResponse=()->{
                if(kind==0)vault.key="replacement";
                if(kind==1)vault.base="https://replacement.invalid";
                if(kind==2)vault.revision+=2;
            };
            responses.add(finalCheck);
            JSONObject stale=MagpieBilling.read(vault,q,0);
            check(requests.size()==4&&finalCheck.disconnected&&"unavailable".equals(stale.getString("reason"))
                &&stale.getJSONArray("rows").length()==0&&stale.getJSONArray("quotas").length()==0);
        }
        requests.clear();
        check(MagpieBilling.read(new Vault(),q,-1).getJSONArray("quotas").length()==0&&requests.isEmpty());
        System.out.println("PASS Android native billing: request scope, no redirect follow-up, private field removal, known cost, bounds, ownership");
    }
}
JAVA
"$jdk/bin/javac" --release 8 -cp "$work/json.jar" -d "$work/classes" "$src/"*.java android/src/top/sushuheng/seekdeck/{Budgets,MagpieBilling}.java
"$jdk/bin/java" -cp "$work/classes:$work/json.jar" top.sushuheng.seekdeck.Test
