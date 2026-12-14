package top.sushuheng.seekdeck;
import java.net.*;
import java.time.Instant;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.regex.*;
import org.json.*;
import static top.sushuheng.seekdeck.Transport.*;
final class Budgets {
    static Double number(Object o){
        try{double d=Double.parseDouble(o.toString().trim());return Double.isFinite(d)&&Math.abs(d)<=1e15?d:null;}catch(Exception e){return null;}
    }
    static Long time(String v){try{return Instant.parse(v).toEpochMilli();}catch(Exception e){return null;}}
    static double pct(double d){return Math.min(100,Math.max(0,d));}
    static String label(String x){switch(x.toLowerCase(Locale.ROOT).replace(" ","")){
        case "5h":case "5hours":return "5h";
        case "7d":case "weekly":case "week":case "7days":return "7d";
        case "month":case "monthly":case "30d":return "month";
        case "lifetime":case "total":case "alltime":return "lifetime";
        case "24h":case "daily":case "day":return "period";
        default:return "";
    }}
    static final class TransientFailure extends java.io.IOException {}
    static Object fetch(String url,String key)throws Exception{
        HttpURLConnection h=http(url,"GET");h.setReadTimeout(16000);auth(h,key,false);
        try{
            int status=h.getResponseCode();
            if(status==500||status==502||status==503||status==504)throw new TransientFailure();
            if(status!=200&&status!=403&&status!=401)throw new java.io.IOException();
            if(status!=200){
                String code="";
                try{JSONObject error=new JSONObject(new String(limited(h.getErrorStream(),16000),StandardCharsets.UTF_8));
                    code=error.optString("code",error.optJSONObject("error")==null?"":error.optJSONObject("error").optString("code"));}
                catch(Exception ignored){}
                if("gateway_key_held".equals(code))return obj("held",true);
                throw new SecurityException();
            }
            return new JSONTokener(new String(limited(h.getInputStream(),750000),StandardCharsets.UTF_8)).nextValue();
        }finally{h.disconnect();}
    }
    static Object read(Vault v,JSONObject q)throws Exception{
        String id=q.getString("connectionId"),kind=id.equals("deepseek")?"deepseek":"magpie";
        if(!id.equals("deepseek")&&!id.equals("magpie"))return obj("kind","unsupported","status","unsupported","reason","not-supported");
        String key=v.secret(id);if(key.isEmpty())return obj("kind",kind,"status","unavailable","reason","no-key");
        try{
            if(id.equals("deepseek")){
                JSONObject raw=(JSONObject)fetch(Vault.OFFICIAL+"/user/balance",key);
                JSONArray rows=raw.getJSONArray("balance_infos"),balances=new JSONArray();Set<String> seen=new HashSet<>();
                for(int i=0;i<rows.length()&&i<20;i++){
                    JSONObject r=rows.optJSONObject(i);if(r==null)continue;
                    String currency=r.optString("currency");if(!currency.matches("[A-Z]{3}")||!seen.add(currency))continue;
                    JSONObject item=obj("currency",currency);
                    for(String[] m:new String[][]{{"total_balance","total"},{"granted_balance","granted"},{"topped_up_balance","toppedUp"}}){
                        Double n=number(r.opt(m[0]));if(n!=null)item.put(m[1],n);}
                    if(item.length()>1)balances.put(item);
                }
                if(balances.length()>0)return result(kind,"provider",balances,new JSONArray());
            }else{
                JSONObject c=v.config(id);
                String model=q.optString("modelId");
                JSONObject body=(JSONObject)fetch(route(c,"magpie/limit"),key);
                {
                    JSONObject scoped=gatewayLimit(body,model);
                    if(scoped!=null)return scoped;
                    // /me is bound to this credential; never fetch the global ledger.
                    if(MagpieBilling.fullCallerCandidate(body)){
                        Object own=fetch(route(c,"magpie/me"),key);
                        if(!(own instanceof JSONObject) || !"unrestricted".equals(MagpieBilling.fallback(
                              (JSONObject)own,body,"all",new JSONArray()).optString("reason")))
                            return obj("kind",kind,"status","unavailable","reason","unavailable");
                        JSONObject unlimited=result(kind,"gateway-key",new JSONArray(),new JSONArray());
                        unlimited.put("unlimited",true);
                        return unlimited;
                    }
                    JSONArray issuer=body.optJSONArray("issuerLimits");
                    if((body.has("held")&&!Boolean.FALSE.equals(body.opt("held")))
                            || !(Boolean.FALSE.equals(body.opt("limited")) || onlyUnrelated(body,model))
                            || (!body.isNull("issuerLimits")&&(issuer==null||issuer.length()>0)))
                        return obj("kind",kind,"status","unavailable","reason",body.optBoolean("held")?"forbidden":"unavailable");
                }
                Object raw;
                try{raw=fetch(route(c,"magpie/quotas"),key);}
                catch(SecurityException e){throw e;}
                catch(Exception e){return obj("kind",kind,"status","unavailable","reason","unavailable");}
                JSONArray rows=raw instanceof JSONArray?(JSONArray)raw:raw instanceof JSONObject?((JSONObject)raw).optJSONArray("data"):null;
                int sep=model.indexOf('/');
                if(rows!=null&&sep>0){
                    String vendor=model.substring(0,sep).toLowerCase(Locale.ROOT);JSONObject best=null;long served=-1;
                    for(int i=0;i<rows.length()&&i<500;i++){
                        JSONObject row=rows.optJSONObject(i);if(row==null||(!row.isNull("error")&&!row.optString("error").isEmpty()))continue;
                        String type=row.optString("kind"),tag=row.optString("provider").toLowerCase(Locale.ROOT);
                        if(!tag.equals(vendor)&&!(tag.matches("deepseek(-ai)?")&&vendor.matches("deepseek(-ai)?")))continue;
                        if(vendor.matches("deepseek(-ai)?")?!type.equals("balance"):vendor.equals("codex")?!type.equals("subscription"):
                            vendor.equals("opencode-go")?!type.equals("plan"):!type.matches("balance|plan|subscription"))continue;
                        Long check=time(row.optString("lastServedAt"));long stamp=check==null?0:check;
                        if(stamp>=served){served=stamp;best=row;}
                    }
                    if(best!=null){
                        JSONArray balances=new JSONArray(),quotas=new JSONArray();
                        Matcher matcher=Pattern.compile("^(USD|CNY|RMB|¥|￥|\\$)\\s*(-?[0-9,.]+)(?: left)?$",Pattern.CASE_INSENSITIVE).matcher("");
                        for(String piece:best.optString("balance").split("·")){
                            if(balances.length()>=8)break;
                            if(matcher.reset(piece.trim()).matches()){
                                Double n=number(matcher.group(2).replace(",",""));if(n!=null)balances.put(obj("currency",matcher.group(1).matches("(?i)USD|\\$")?"USD":"CNY","total",n));
                            }
                        }
                        JSONArray windows=best.optJSONArray("windows");
                        if(windows!=null)for(int i=0;i<windows.length()&&i<16;i++){
                            JSONObject w=windows.optJSONObject(i);if(w==null||w.optBoolean("unlimited")||!w.optString("text").isEmpty())continue;
                            String l=label(w.optString("name"));if(l.isEmpty())continue;
                            Double used=number(w.opt("used")),left=number(w.opt("remaining"));
                            if(used==null&&left!=null)used=100-left;if(used==null)continue;
                            quotas.put(obj("label",l,"usedPercent",pct(used),"resetAt",time(w.optString("resetsAt"))));
                        }
                        if(balances.length()>0||quotas.length()>0){
                            JSONObject out=result(kind,"provider",balances,quotas);
                            Long stamped=time(best.optString("asOf"));
                            out.put("stale",stamped!=null||best.optBoolean("readDeferred"));
                            out.put("reportedAt",stamped!=null?stamped:time(best.optString("readAt")));
                            return out;
                        }
                    }
                }

            }
            return obj("kind",kind,"status","unavailable","reason","not-supported");
        }catch(SecurityException e){return obj("kind",kind,"status","unavailable","reason","forbidden");}
        catch(TransientFailure|SocketTimeoutException|UnknownHostException|ConnectException e){return obj("kind",kind,"status","unavailable","reason","transient");}
        catch(Exception e){return obj("kind",kind,"status","unavailable","reason","unavailable");}
    }
    static JSONObject gatewayLimit(JSONObject body,String model)throws JSONException {
        if(!(body.opt("limited") instanceof Boolean))return null;
        JSONArray limits=body.optJSONArray("limits"),quotas=new JSONArray();
        if(!body.isNull("limits")&&limits==null)return null;
        if(limits==null||limits.length()==0){limits=new JSONArray();if(body.optJSONObject("limit")!=null)limits.put(body.getJSONObject("limit"));}
        if(!Boolean.TRUE.equals(body.opt("limited")))limits=new JSONArray();
        JSONArray issuer=body.optJSONArray("issuerLimits");
        if(!body.isNull("issuerLimits")&&issuer==null)return null;
        if(limits.length()+(issuer==null?0:issuer.length())>256)return null;
        JSONArray applicable=new JSONArray();
        for(JSONArray group:new JSONArray[]{limits,issuer})if(group!=null)
            for(int k=0;k<group.length();k++){
                JSONObject row=group.optJSONObject(k);
                if(row==null||!validScope(row))return null;
                applicable.put(row);
            }
        for(int i=0;i<applicable.length();i++){
            JSONObject row=applicable.optJSONObject(i);if(!matches(row,model))continue;
            String period=row.optString("period").toLowerCase(Locale.ROOT),l=label(period);Double hours=number(row.opt("hours")),days=number(row.opt("days"));
            if(hours==null&&days!=null)hours=days*24;
            if(period.equals("account")){l=label(row.optString("accountWindow"));if(l.isEmpty())l="account";}
            else if(hours!=null&&hours==5)l="5h";else if(hours!=null&&hours==168)l="7d";
            if(l.isEmpty())l="period";
            if(period.matches("day|daily"))l="day";
            if(period.matches("week|weekly"))l="week";
            if(period.equals("hours")&&hours!=null)l="hours";
            if(period.equals("days")&&days!=null)l="days";
            for(String[] units:new String[][]{{"tokenLimit","tokensLeft","tokens"},{"costLimit","costLeft","USD"}}){
                Double cap=number(row.opt(units[0])),rem=number(row.opt(units[1]));if(cap==null||cap<=0)continue;
                JSONObject quota=obj("label",l,"unit",units[2],"limit",cap,"remaining",rem);
                if(days!=null&&days>0&&days<=3650)quota.put("windowDays",days);
                if(hours!=null&&hours>0&&hours<=87600)quota.put("windowHours",hours);
                if(!Boolean.TRUE.equals(row.opt("resetUnknown")))quota.put("resetAt",time(row.optString("reset")));
                if(rem!=null)quota.put("usedPercent",pct(100-rem/cap*100));quotas.put(quota);
            }
        }
        if(quotas.length()>0)return result("magpie","gateway-key",new JSONArray(),quotas);
        return null;
    }
    static boolean direct(String model){return model.contains("/")&&!model.startsWith("group/")&&!model.startsWith("auto/");}
    static boolean validPattern(Object v){
        return v instanceof String && ((String)v).matches("[A-Za-z0-9_.-]+/(?:[A-Za-z0-9_.:@+-]+|\\*)");
    }
    static boolean validScope(JSONObject row){
        JSONArray names=row.optJSONArray("models");
        if(names==null)return !row.has("models");
        for(int i=0;i<names.length();i++)if(!validPattern(names.opt(i)))return false;
        return true;
    }
    static boolean matches(JSONObject row,String model){
        JSONArray scopes=row.optJSONArray("models");
        if(scopes==null)return !row.has("models");
        if(scopes.length()==0)return true;
        if(!direct(model))return false;
        if(!validScope(row))return false;
        for(int i=0;i<scopes.length();i++){
            String pattern=scopes.optString(i);
            if(pattern.equals(model)||(pattern.endsWith("/*")&&model.startsWith(pattern.substring(0,pattern.length()-1))))return true;
        }
        return false;
    }
    static boolean onlyUnrelated(JSONObject value,String model){
        if(!Boolean.TRUE.equals(value.opt("limited"))||!direct(model))return false;
        JSONArray rows=value.optJSONArray("limits");
        if(rows==null||rows.length()==0||rows.length()>256)return false;
        for(int i=0;i<rows.length();i++){
            JSONObject r=rows.optJSONObject(i);JSONArray names=r==null?null:r.optJSONArray("models");
            if(names==null||names.length()==0||matches(r,model))return false;
            for(int j=0;j<names.length();j++)if(!validPattern(names.opt(j)))return false;
        }
        return true;
    }
    static JSONObject result(String kind,String scope,JSONArray balances,JSONArray quotas){
        return obj("kind",kind,"status","available","scope",scope,"checkedAt",System.currentTimeMillis(),"balances",balances,"quotas",quotas);
    }
}
