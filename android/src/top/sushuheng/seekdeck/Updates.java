package top.sushuheng.seekdeck;
import android.content.Context;
import android.content.pm.*;
import android.os.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import static top.sushuheng.seekdeck.Transport.*;
final class Updates {
    static final String FEED_ROOT="https://cnb.cool/sushuheng.top/pan/-/releases/download/APK/";
    static final long CAP=100L*1024*1024;
    static long number(PackageInfo p){return Build.VERSION.SDK_INT>=28?p.getLongVersionCode():p.versionCode;}
    static PackageInfo self(Context c)throws Exception{return c.getPackageManager().getPackageInfo(c.getPackageName(),flags());}
    static int flags(){return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;}
    static JSONObject current(Context c){
        try{PackageInfo p=self(c);return obj("phase","idle","current",p.versionName,"currentBuild",Long.toString(number(p)));}
        catch(Exception e){return obj("phase","idle");}
    }
    static HttpURLConnection open(String url)throws Exception{
        for(int i=0;i<5;i++){
            URI u=new URI(url);if(!"https".equals(u.getScheme())||u.getHost()==null||u.getRawUserInfo()!=null||u.getFragment()!=null)throw new IOException();
            HttpURLConnection h=http(url,"GET");h.setRequestProperty("Accept-Encoding","identity");h.setRequestProperty("Cache-Control","no-cache");
            int status=h.getResponseCode();
            if(status==200)return h;
            String to=h.getHeaderField("Location");h.disconnect();
            if(!Arrays.asList(301,302,303,307,308).contains(status)||to==null)throw new IOException();
            url=u.resolve(to).toString();
        }
        throw new IOException();
    }
    static JSONObject select(Context c)throws Exception{
        HttpURLConnection h=open(FEED_ROOT+"source.json");
        JSONObject feed;
        try{feed=new JSONObject(new String(limited(h.getInputStream(),256000),StandardCharsets.UTF_8));}finally{h.disconnect();}
        if(feed.getInt("schemaVersion")!=1||!c.getPackageName().equals(feed.getString("packageName")))throw new IOException();
        JSONArray versions=feed.getJSONArray("versions");
        if(versions.length()>100)throw new IOException();
        JSONObject best=null,compatible=null;
        Set<Long> codes=new HashSet<>();
        for(int i=0;i<versions.length();i++){
            JSONObject v=versions.getJSONObject(i);
            long code=v.getLong("versionCode"),size=v.getLong("size");
            int min=v.getInt("minSdk");
            if(!codes.add(code)||code<=0||code>2100000000||size<=0||size>CAP||min<26||min>100)throw new IOException();
            String version=v.getString("version");
            if(!version.matches("[0-9]{1,4}\\.[0-9]{1,4}\\.[0-9]{1,4}")||
               !(v.getString("downloadURL").equals(FEED_ROOT+"ShuHengChat-"+version+"-build"+code+".apk")||
                 v.getString("downloadURL").equals(FEED_ROOT+"ShuHengChat-"+version+".apk"))||
               (v.has("canonicalURL")&&!v.optString("canonicalURL").equals(FEED_ROOT+"ShuHengChat-"+version+".apk"))||
               !v.getString("sha256").matches("[a-fA-F0-9]{64}"))throw new IOException();
            if(best==null||code>best.getLong("versionCode"))best=v;
            if(min<=Build.VERSION.SDK_INT&&(compatible==null||code>compatible.getLong("versionCode")))compatible=v;
        }
        return obj("best",best==null?JSONObject.NULL:best,"compatible",compatible==null?JSONObject.NULL:compatible);
    }
    static Object check(Context c){
        try{
            PackageInfo p=self(c);JSONObject selected=select(c),next=selected.optJSONObject("compatible"),best=selected.optJSONObject("best");
            JSONObject out=obj("current",p.versionName,"currentBuild",Long.toString(number(p)),"state","latest");
            if(next!=null&&next.getLong("versionCode")>number(p)){
                return out.put("state","available").put("version",next.getString("version")).put("build",next.getString("versionCode"))
                    .put("notes",next.optString("notes").substring(0,Math.min(4000,next.optString("notes").length())));
            }
            if(best!=null&&best.getLong("versionCode")>number(p)&&best.getInt("minSdk")>Build.VERSION.SDK_INT)
                return out.put("state","incompatible").put("minOS","API "+best.getInt("minSdk"));
            return out;
        }catch(Exception e){return obj("state","error");}
    }
    static String hex(byte[] b){StringBuilder s=new StringBuilder();for(byte v:b)s.append(String.format(Locale.ROOT,"%02x",v&255));return s.toString();}
    static Set<String> signatures(PackageInfo p)throws Exception{
        Signature[] list=Build.VERSION.SDK_INT>=28&&p.signingInfo!=null?p.signingInfo.getApkContentsSigners():p.signatures;
        if(list==null||list.length==0)throw new IOException();
        Set<String> set=new HashSet<>();for(Signature x:list)set.add(hex(MessageDigest.getInstance("SHA-256").digest(x.toByteArray())));
        return set;
    }
    static File download(MainActivity ui,JSONObject q)throws Exception{
        PackageInfo installed=self(ui);
        JSONObject entry=select(ui).optJSONObject("compatible");
        if(entry==null||!entry.getString("versionCode").equals(q.getString("build"))||!entry.getString("version").equals(q.getString("version"))||
            entry.getLong("versionCode")<=number(installed))throw new IOException();
        String url=entry.optString("canonicalURL",entry.getString("downloadURL"));
        File f=ui.transfer("ShuHengChat-"+entry.getString("version")+".apk");
        HttpURLConnection h=open(url);
        boolean succeeded=false;
        try{
            MessageDigest sha=MessageDigest.getInstance("SHA-256");
            long total=entry.getLong("size"),b=0,t=SystemClock.elapsedRealtime(),last=t,prior=0;
            String id=q.getString("id");
            try(InputStream in=h.getInputStream();OutputStream out=new FileOutputStream(f)){
                int n;byte[] buf=new byte[65536];
                while((n=in.read(buf))!=-1){
                    b+=n;if(b>total)throw new Exception("update-integrity");
                    sha.update(buf,0,n);out.write(buf,0,n);long now=SystemClock.elapsedRealtime();
                    if(now-last>=220||b==total){ui.event(obj("type","updateProgress","id",id,"bytes",b,"total",total,"bytesPerSecond",(b-prior)*1000/Math.max(1,now-last)));last=now;prior=b;}
                }
            }
            ui.event(obj("type","updateProgress","id",id,"verifying",true));
            if(b!=total||!hex(sha.digest()).equalsIgnoreCase(entry.getString("sha256")))throw new Exception("update-integrity");
            PackageInfo next=ui.getPackageManager().getPackageArchiveInfo(f.getAbsolutePath(),flags());
            if(next==null||!ui.getPackageName().equals(next.packageName)||number(next)!=entry.getLong("versionCode")||
                !entry.getString("version").equals(next.versionName)||!signatures(installed).equals(signatures(next)))
                throw new Exception("update-integrity");
            succeeded=true;return f;
        }finally{h.disconnect();if(!succeeded)f.delete();}
    }
}
