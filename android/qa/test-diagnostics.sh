#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
jdk="${JAVA_HOME:-$HOME/ipa-development/AndroidToolchain/jdk}"
work="$(mktemp -d)"; trap 'rm -rf -- "$work"' EXIT
mkdir -p "$work/android"/{content,os} "$work/top/sushuheng/seekdeck"
curl -fsSL --max-time 15 'https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar' -o "$work/json.jar"
cat >"$work/android/content/Context.java" <<'JAVA'
package android.content;
public class Context {
    private final SharedPreferences data=new SharedPreferences();
    public static final int MODE_PRIVATE=0;
    public SharedPreferences getSharedPreferences(String n,int m){return data;}
}
JAVA
cat >"$work/android/content/SharedPreferences.java" <<'JAVA'
package android.content;
import java.util.*;
public class SharedPreferences {
    private final Map<String,Object> m=new HashMap<>();
    public boolean getBoolean(String k,boolean d){return (boolean)m.getOrDefault(k,d);}
    public String getString(String k,String d){return (String)m.getOrDefault(k,d);}
    public Editor edit(){return new Editor();}
    public class Editor {
        public Editor putBoolean(String k,boolean v){m.put(k,v);return this;}
        public Editor putString(String k,String v){m.put(k,v);return this;}
        public void apply(){}
    }
}
JAVA
cat >"$work/android/os/Build.java" <<'JAVA'
package android.os;
public class Build { public static class VERSION { public static final int SDK_INT=33; } }
JAVA
cat >"$work/top/sushuheng/seekdeck/Transport.java" <<'JAVA'
package top.sushuheng.seekdeck;
import org.json.*;
class Transport { static JSONObject obj(Object... x){
    JSONObject o=new JSONObject();for(int i=0;i<x.length;i+=2)o.put((String)x[i],x[i+1]);return o;
}}
JAVA
cat >"$work/top/sushuheng/seekdeck/DiagnosticTest.java" <<'JAVA'
package top.sushuheng.seekdeck;
import android.content.Context;
import org.json.*;
public class DiagnosticTest {
    static void check(boolean ok){if(!ok)throw new AssertionError();}
    static JSONArray rows(DiagnosticLog d){return d.snapshot().getJSONArray("entries");}
    public static void main(String[] args){
        Context c=new Context();DiagnosticLog d=new DiagnosticLog(c,false);
        check(!d.snapshot().getBoolean("enabled")&&rows(d).length()==0);
        d.feature("chatNew","completed");check(rows(d).length()==0);
        check(d.setEnabled(true));int tx=d.ticket();check(d.snapshot().getBoolean("enabled"));
        d.feature("sk-secret","completed");d.script("https://private.example");d.add("network","response","chat","KEY_SECRET",429,50);
        check(rows(d).length()==2 && !d.exportText().contains("secret")&&!d.exportText().contains("KEY_SECRET"));
        check(d.exportText().contains("status=429"));
        for(int i=0;i<340;i++)d.feature("attachmentAdd","completed");
        check(rows(d).length()==300);
        d=new DiagnosticLog(c,false);check(d.snapshot().getBoolean("enabled")&&rows(d).length()==300);
        int previous=d.ticket();check(d.clear());d.addIfCurrent(previous,"network","response","chat","POST",200,1);
        check(rows(d).length()==0&&d.exportText()==null);
        d.feature("chatOpen","completed");check(d.setEnabled(false));d.feature("chatNew","completed");
        check(rows(d).length()==1&&d.exportText()==null);
        d=new DiagnosticLog(c,true);check(!d.snapshot().getBoolean("enabled"));
        System.out.println("PASS actual Android diagnostic class: default off, opt-in, allowlist, export, cap, persistence, clear, stop");
    }
}
JAVA
"$jdk/bin/javac" --release 8 -cp "$work/json.jar" -d "$work/classes" $(find "$work" -name '*.java') android/src/top/sushuheng/seekdeck/DiagnosticLog.java
"$jdk/bin/java" -cp "$work/classes:$work/json.jar" top.sushuheng.seekdeck.DiagnosticTest
