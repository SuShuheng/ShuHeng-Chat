#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
work="$(mktemp -d)"
trap 'rm -rf -- "$work"' EXIT
java_home="${JAVA_HOME:-$HOME/ipa-development/AndroidToolchain/jdk}"
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-$HOME/ipa-development/AndroidToolchain/sdk}}"
src="$work/src/top/sushuheng/seekdeck"
mkdir -p "$src" "$work/src/android/util" "$work/cache"
curl -fsSL --max-time 15 https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar -o "$work/json.jar"
cat > "$work/src/android/util/Base64.java" <<'JAVA'
package android.util;
public class Base64 {
    public static final int NO_WRAP=2;
    public static byte[] decode(String value,int flags){return java.util.Base64.getDecoder().decode(value);}
}
JAVA
cat > "$src/MainActivity.java" <<'JAVA'
package top.sushuheng.seekdeck;
import java.io.File;
class MainActivity {
    final File cache;
    final Vault vault=new Vault();
    MainActivity(File cache){this.cache=cache;}
    File getCacheDir(){return cache;}
    static class Vault { String secret(String name){throw new AssertionError("Light parsing must not read secrets");} }
}
JAVA
cat > "$src/Transport.java" <<'JAVA'
package top.sushuheng.seekdeck;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
class Transport {
    static final byte[] document="small synthetic Android attachment".getBytes(StandardCharsets.UTF_8);
    static boolean valid(String id){return id.matches("[0-9a-fA-F-]{36}");}
    static final String endpoint="https://mineru.oss-cn-shanghai.aliyuncs.com/fixture";
    static final List<String> requests=new ArrayList<>();
    static boolean failSubmission=false;
    static FakeUpload upload;
    static JSONObject obj(Object... pairs){
        JSONObject out=new JSONObject();
        for(int i=0;i<pairs.length;i+=2)out.put((String)pairs[i],pairs[i+1]);
        return out;
    }
    static HttpURLConnection http(String url,String method)throws Exception{
        String step=method+" "+url;
        requests.add(step);
        if(step.equals("PUT "+endpoint)){
            upload=new FakeUpload();
            return upload;
        }
        String response;
        if(step.equals("POST "+Documents.LIGHT+"file"))response=failSubmission
            ? obj("code",1).toString()
            : obj("code",0,"data",obj("task_id","test","file_url",endpoint)).toString();
        else if(step.equals("GET "+Documents.LIGHT+"test"))
            response=obj("code",0,"data",obj("state","done","markdown_url",endpoint)).toString();
        else if(step.equals("GET "+endpoint))response="# Extracted";
        else throw new AssertionError(step);
        return new FakeConnection(url,response);
    }
    static void auth(HttpURLConnection c,String token,boolean flag){
        if(!token.isEmpty()||flag)throw new AssertionError("unexpected authorization");
    }
    static void json(HttpURLConnection c,JSONObject req){
        if(!req.getString("file_name").endsWith(".docx"))throw new AssertionError("invalid extension");
    }
    static JSONObject readObject(HttpURLConnection c,int max)throws Exception{
        try(InputStream in=c.getInputStream()){return new JSONObject(new String(limited(in,max),StandardCharsets.UTF_8));}
        finally{c.disconnect();}
    }
    static byte[] limited(InputStream in,int max)throws Exception{
        byte[] bytes=new byte[in.available()];int n=in.read(bytes);
        if(n<0||n>max)throw new IOException();
        return Arrays.copyOf(bytes,n);
    }
    static class FakeConnection extends HttpURLConnection {
        final byte[] reply;
        boolean closed=false;
        FakeConnection(String url,String reply)throws Exception{super(new URL(url));this.reply=reply.getBytes(StandardCharsets.UTF_8);}
        public int getResponseCode(){return 200;}
        public InputStream getInputStream(){return new ByteArrayInputStream(reply);}
        public void disconnect(){closed=true;}
        public boolean usingProxy(){return false;}
        public void connect(){}
    }
    static class FakeUpload extends FakeConnection {
        final ByteArrayOutputStream body=new ByteArrayOutputStream();
        FakeUpload()throws Exception{super(endpoint,"");}
        public OutputStream getOutputStream(){
            if(!"application/octet-stream".equals(getRequestProperty("Content-Type")))throw new AssertionError();
            if(fixedContentLengthLong!=document.length)throw new AssertionError();
            return body;
        }
    }
}
JAVA
cat > "$src/Test.java" <<'JAVA'
package top.sushuheng.seekdeck;
import java.io.File;
import java.util.Arrays;
import org.json.*;
import static top.sushuheng.seekdeck.Transport.*;
public class Test {
    static void check(boolean expected,String reason){if(!expected)throw new AssertionError(reason);}
    public static void main(String[] args)throws Exception{
        MainActivity ui=new MainActivity(new File(args[0]));
        Documents docs=new Documents();
        String id="17fc6e0d-c688-4d66-a9be-0e25d08443d9";
        String body=java.util.Base64.getEncoder().encodeToString(document);
        JSONObject parse=obj("id",id,"extension","docx");
        JSONObject stage=obj("id",id,"size",document.length);
        JSONObject append=obj("id",id,"offset",0,"body",body);
        JSONObject inline=(JSONObject)docs.run(ui,obj("id",id,"extension","docx","body",body));
        check("stagingFailed".equals(inline.getString("error"))&&requests.isEmpty(),"native must reject an unstaged body");
        check(docs.stage(ui,stage),"initial staging");
        check(!docs.append(obj("id",id,"offset",1,"body",body)),"wrong chunk offset");
        check("stagingFailed".equals(((JSONObject)docs.run(ui,parse)).getString("error")),"incomplete staged data");
        check(requests.isEmpty(),"invalid data did not reach transport");
        check(docs.append(append),"valid append");
        JSONObject result=(JSONObject)docs.run(ui,parse);
        check("# Extracted".equals(result.getString("markdown")),"markdown");
        check(requests.size()==4,"create, upload, poll and result");
        check(upload.closed&&Arrays.equals(upload.body.toByteArray(),document),"complete staged bytes delivered");
        check(ui.getCacheDir().list().length==0,"cleanup after success");
        check(docs.stage(ui,stage)&&docs.append(append),"stage again after success");
        failSubmission=true;
        check("submitFailed".equals(((JSONObject)docs.run(ui,parse)).getString("error")),"submission failure is preserved");
        check(ui.getCacheDir().list().length==0,"cleanup after failure");
        check(docs.stage(ui,stage),"stage after failure");
        docs.cancel(id);
        check(ui.getCacheDir().list().length==0,"cleanup after cancel");
        System.out.println("PASS Android native MinerU: staged small document uploaded byte-for-byte and parsed; failures and cancellation clean up");
    }
}
JAVA
"$java_home/bin/javac" --release 8 -cp "$work/json.jar:$sdk/platforms/android-35/android.jar" -d "$work/classes" \
  "$work/src/android/util/Base64.java" "$src/"*.java android/src/top/sushuheng/seekdeck/Documents.java
"$java_home/bin/java" -cp "$work/classes:$work/json.jar:$sdk/platforms/android-35/android.jar" top.sushuheng.seekdeck.Test "$work/cache"
