package top.sushuheng.seekdeck;
import android.content.*;
import android.security.keystore.*;
import android.util.Base64;
import org.json.*;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.UUID;

final class Vault {
    static final String OFFICIAL="https://api.deepseek.com";
    final SharedPreferences preferences;
    String epoch=UUID.randomUUID().toString();
    private long magpieRevision;
    synchronized long magpieRevision(){return magpieRevision;}
    Vault(Context c){preferences=c.getSharedPreferences("local",0);}
    private synchronized javax.crypto.SecretKey key()throws Exception{
        KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
        String alias="shuheng-credentials-v1";
        if(ks.containsAlias(alias))return (javax.crypto.SecretKey)ks.getKey(alias,null);
        KeyGenerator gen=KeyGenerator.getInstance("AES","AndroidKeyStore");
        gen.init(new KeyGenParameterSpec.Builder(alias,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build());
        return gen.generateKey();
    }
    String secret(String id)throws Exception{
        String entry=preferences.getString("secret:"+id,"");if(entry.isEmpty())return "";
        String[] p=entry.split(":",2);Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(p[0],Base64.NO_WRAP)));
        c.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        return new String(c.doFinal(Base64.decode(p[1],Base64.NO_WRAP)),StandardCharsets.UTF_8);
    }
    void secret(String id,String value)throws Exception{
        if(value.isEmpty())return;
        if(!value.matches("[!-~]{1,4096}"))throw new Exception("connection-invalid");
        encryptSecret(id,value);
    }
    void davSecret(String id,String value)throws Exception {
        if(value.isEmpty())return;
        if(!id.matches("chat-dav[|][a-f0-9]{64}[|](material|pass|recovery)") ||
           value.getBytes(StandardCharsets.UTF_8).length>4096 ||
           value.codePoints().anyMatch(Character::isISOControl))throw new Exception("dav-keychain");
        encryptSecret(id,value);
    }
    private void encryptSecret(String id,String value)throws Exception {
        Cipher c=Cipher.getInstance("AES/GCM/NoPadding");c.init(Cipher.ENCRYPT_MODE,key());
        c.updateAAD(id.getBytes(StandardCharsets.UTF_8));
        String blob=Base64.encodeToString(c.getIV(),Base64.NO_WRAP)+":"+Base64.encodeToString(c.doFinal(value.getBytes(StandardCharsets.UTF_8)),Base64.NO_WRAP);
        if(!preferences.edit().putString("secret:"+id,blob).commit())throw new Exception("connection-save");
    }
    JSONObject config(String id)throws Exception{
        if(id.equals("deepseek"))return Transport.obj("id","deepseek","kind","official","label","DeepSeek API","base",OFFICIAL,"format","messages","hasKey",!secret(id).isEmpty());
        String raw=preferences.getString("provider:"+id,null);
        if(raw==null)throw new Exception("connection-invalid");
        return new JSONObject(raw).put("hasKey",!secret(id).isEmpty());
    }
    JSONArray connections()throws Exception{
        JSONArray all=new JSONArray().put(config("deepseek"));
        for(String k:preferences.getAll().keySet())if(k.startsWith("provider:"))all.put(config(k.substring(9)));
        return all;
    }
    synchronized JSONObject save(JSONObject o)throws Exception{
        String kind=o.optString("kind"), id=o.optString("id");
        if(kind.equals("official"))id="deepseek";
        else if(kind.equals("magpie"))id="magpie";
        else if(kind.equals("custom")){
            if(id.isEmpty())id=UUID.randomUUID().toString();
            if(!id.matches("[a-zA-Z0-9_-]{5,96}")||id.equals("magpie")||id.equals("deepseek"))throw new Exception("connection-invalid");
        }else throw new Exception("connection-invalid");
        if(!id.equals("deepseek")){
            String label=o.optString("label",kind.equals("magpie")?"Magpie":"Custom").trim();
            String format=o.optString("format","completions");
            if(label.isEmpty()||label.length()>120||!format.matches("messages|completions|responses"))throw new Exception("connection-invalid");
            String base=Transport.base(o.getString("base"));
            JSONObject c=Transport.obj("id",id,"kind",kind,"label",label,"base",base,"format",format);
            // Invalidate an in-flight billing read even if this save fails after
            // updating the secret, or if two saves later restore the same values.
            if(id.equals("magpie")) magpieRevision++;
            secret(id,o.optString("secret").trim());
            if(!preferences.edit().putString("provider:"+id,c.toString()).commit())throw new Exception("connection-save");
        }else secret(id,o.optString("secret").trim());
        return config(id);
    }
    JSONObject status()throws Exception{
        boolean official=!secret("deepseek").isEmpty();
        return Transport.obj("ready",official,"registry",true,"officialKeyReady",official,"durableChat",true,
            "durableImages",false,"attachmentSources",true,"epoch",epoch,"mode","official","format","completions","model","deepseek-flash","base",OFFICIAL);
    }
}
