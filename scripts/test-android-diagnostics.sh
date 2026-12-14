#!/usr/bin/env bash
# Supply an offline org.json implementation (Android JSON replacement or upstream).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${ANDROID_DIAGNOSTIC_JSON_JAR:?Set ANDROID_DIAGNOSTIC_JSON_JAR to a local org.json runtime JAR}"
jar=$(realpath "$ANDROID_DIAGNOSTIC_JSON_JAR")
tmp=$(mktemp -d -t shuheng-android-diagnostics.XXXXXXXX)
trap 'if [[ "$tmp" == /tmp/shuheng-android-diagnostics.* ]]; then rm -rf -- "$tmp"; fi' EXIT
cd "$tmp"
mkdir -p android/{content,os,util} top/sushuheng/seekdeck classes
cat >android/content/Context.java <<'JAVA'
package android.content;
public abstract class Context {
    public static final int MODE_PRIVATE=0;
    public abstract SharedPreferences getSharedPreferences(String name,int mode);
    public abstract java.io.File getNoBackupFilesDir();
}
JAVA
cat >android/content/SharedPreferences.java <<'JAVA'
package android.content;
public interface SharedPreferences {
    boolean getBoolean(String key,boolean fallback);
    String getString(String key,String fallback);
    boolean contains(String key);
    Editor edit();
    interface Editor {
        Editor putBoolean(String key,boolean value);
        Editor remove(String key);
        boolean commit();
        void apply();
    }
}
JAVA
cat >android/os/Build.java <<'JAVA'
package android.os;
public final class Build {public static final class VERSION {public static final int SDK_INT=35;}}
JAVA
cat >android/util/AtomicFile.java <<'JAVA'
package android.util;
import java.io.*;
public final class AtomicFile {
    private final File path,temp;
    public AtomicFile(File file){path=file;temp=new File(path+".new");}
    public File getBaseFile(){return path;}
    public FileInputStream openRead()throws IOException{return new FileInputStream(path);}
    public FileOutputStream startWrite()throws IOException{return new FileOutputStream(temp);}
    public void finishWrite(FileOutputStream out){
        try{out.close();java.nio.file.Files.move(temp.toPath(),path.toPath(),java.nio.file.StandardCopyOption.REPLACE_EXISTING);}
        catch(IOException e){throw new UncheckedIOException(e);}
    }
    public void failWrite(FileOutputStream out){try{out.close();}catch(IOException ignored){}temp.delete();}
    public void delete(){path.delete();temp.delete();}
}
JAVA
cat >top/sushuheng/seekdeck/Transport.java <<'JAVA'
package top.sushuheng.seekdeck;
import org.json.*;
final class Transport {
    static JSONObject obj(Object... args){
        JSONObject value=new JSONObject();
        try{for(int i=0;i<args.length;i+=2)value.put((String)args[i],args[i+1]);}
        catch(JSONException error){throw new IllegalArgumentException(error);}
        return value;
    }
}
JAVA
cat >top/sushuheng/seekdeck/Test.java <<'JAVA'
package top.sushuheng.seekdeck;
import android.content.SharedPreferences;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import org.json.*;
import static top.sushuheng.seekdeck.Transport.obj;

final class Test {
    static final class Prefs implements SharedPreferences,SharedPreferences.Editor{
        final Map<String,Object> values=new HashMap<>();
        public boolean getBoolean(String k,boolean fallback){return (boolean)values.getOrDefault(k,fallback);}
        public String getString(String k,String fallback){return (String)values.getOrDefault(k,fallback);}
        public boolean contains(String k){return values.containsKey(k);}
        public Editor edit(){return this;}
        public Editor putBoolean(String k,boolean v){values.put(k,v);return this;}
        public Editor remove(String k){values.remove(k);return this;}
        public boolean commit(){return true;}
        public void apply(){}
    }
    static void verify(boolean yes){if(!yes)throw new AssertionError();}
    public static void main(String[] args)throws Exception{
        Path directory=Paths.get(args[0]);
        Path file=directory.resolve("shuheng-diagnostics-v2.jsonl");
        Prefs prefs=new Prefs();
        DiagnosticLog disabled=new DiagnosticLog(prefs,directory.toFile(),false);
        disabled.add("app","completed","appForeground");
        verify(!Files.exists(file));
        JSONArray old=new JSONArray();
        for(int i=0;i<320;i++) old.put(obj("time",System.currentTimeMillis(),"area","network","event","response",
            "operation","chat","status",200,"raw","PRIVATE https://private.invalid"));
        prefs.values.put("entries",old.toString());
        prefs.values.put("enabled",true);
        DiagnosticLog log=new DiagnosticLog(prefs,directory.toFile(),false);
        JSONObject first=log.snapshot(-1);
        verify(first.getJSONArray("entries").length()==320&&!prefs.contains("entries"));
        verify(log.snapshot(first.getLong("revision")).optBoolean("unchanged"));
        int ticket=log.ticket();
        log.stream(ticket,"streamFirstBytes","chat","POST",200,25,"PRIVATE",42,90,1,0);
        log.recovery("replayBridgeFailed");
        log.recovery("https://private.invalid");
        for(int i=0;i<9000;i++){
            log.stream(ticket,"transportFailure","chat","POST",200,439703,"replayByteLimit",i+1,9050000,i,150);
            verify(Files.size(file)<=1_000_000);
        }
        JSONObject current=log.snapshot(first.getLong("revision"));
        JSONArray rows=current.getJSONArray("entries");
        verify(rows.length()>300&&current.getInt("maxBytes")==1_000_000);
        verify(current.getInt("storedBytes")==Files.size(file));
        verify(rows.optJSONObject(0).optInt("trace")>1);
        verify(rows.optJSONObject(rows.length()-1).optInt("trace")==9000);
        String exported=log.exportText();
        verify(exported.getBytes(StandardCharsets.UTF_8).length<=1_000_000);
        verify(exported.contains("lastDataAgoMs=150")&&exported.contains("detail=replayByteLimit")&&!exported.contains("PRIVATE"));
        Files.write(file,"{\"interrupted\"\n".getBytes(StandardCharsets.UTF_8),StandardOpenOption.APPEND);
        DiagnosticLog reopened=new DiagnosticLog(prefs,directory.toFile(),false);
        verify(reopened.snapshot(-1).getJSONArray("entries").length()==rows.length());
        verify(!Files.readString(file).contains("interrupted"));
        reopened.setEnabled(false);
        verify(reopened.snapshot(-1).getJSONArray("entries").length()==0&&reopened.exportText()==null);
        reopened.setEnabled(true);
        reopened.clear();
        verify(reopened.snapshot(-1).getJSONArray("entries").length()==0&&!Files.exists(file));
        reopened.addIfCurrent(ticket,"app","completed","appForeground","",0,-1);
        verify(!Files.exists(file));
        System.out.println("PASS Android log: migration, no line cap, bounded rolling/export, revision, redaction, interrupted record and clearing");
    }
}
JAVA
javac -cp "$jar" -d classes android/content/*.java android/os/*.java android/util/*.java \
  top/sushuheng/seekdeck/*.java "$OLDPWD/android/src/top/sushuheng/seekdeck/DiagnosticLog.java"
java -cp "classes:$jar" top.sushuheng.seekdeck.Test "$tmp"
