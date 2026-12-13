package top.sushuheng.seekdeck;

import android.util.Xml;
import okhttp3.*;
import org.json.*;
import org.xmlpull.v1.XmlPullParser;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.text.Normalizer;
import java.util.*;
import java.util.concurrent.TimeUnit;
import javax.crypto.*;
import javax.crypto.spec.*;
import javax.net.ssl.SSLException;

import static top.sushuheng.seekdeck.Transport.obj;

final class ChatDav {
    private static final String ROOT="ShuHengChat-Sync-v2", CONFIG="chat-dav-config-v2";
    private static final byte[] MAGIC=utf("SHC-PWD1");
    private static final int MAX=8*1024*1024;
    private static final SecureRandom RNG=new SecureRandom();
    private static final OkHttpClient HTTP=new OkHttpClient.Builder().followRedirects(false)
        .followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(16,TimeUnit.SECONDS).readTimeout(16,TimeUnit.SECONDS).callTimeout(55,TimeUnit.SECONDS).build();
    private static final MediaType BIN=MediaType.parse("application/octet-stream"), XML=MediaType.parse("application/xml; charset=utf-8");
    private final Vault vault;
    ChatDav(Vault v){vault=v;}

    static final class Failure extends Exception {Failure(String code){super(code);}}
    private static Failure err(String code){return new Failure("dav-"+code);}
    static String failure(Exception e){
        if(e instanceof Failure||"dav-keychain".equals(e.getMessage()))return e.getMessage();
        if(e instanceof SSLException)return "dav-tls";
        if(e instanceof IOException)return "dav-offline";
        return "dav-transport";
    }
    private static byte[] utf(String s){return s.getBytes(StandardCharsets.UTF_8);}
    private static byte[] concat(byte[] a,byte[] b){
        byte[] result=Arrays.copyOf(a,a.length+b.length);System.arraycopy(b,0,result,a.length,b.length);return result;
    }
    private static String hex(byte[] b){
        char[] chars="0123456789abcdef".toCharArray(), out=new char[b.length*2];
        for(int i=0;i<b.length;i++){int v=b[i]&255;out[2*i]=chars[v>>>4];out[2*i+1]=chars[v&15];}
        return new String(out);
    }
    private static byte[] random(int n){byte[] out=new byte[n];RNG.nextBytes(out);return out;}
    private static byte[] sha(byte[] bytes)throws GeneralSecurityException{return MessageDigest.getInstance("SHA-256").digest(bytes);}
    private static byte[] mac(byte[] key,byte[] bytes)throws GeneralSecurityException{
        Mac h=Mac.getInstance("HmacSHA256");h.init(new SecretKeySpec(key,"HmacSHA256"));return h.doFinal(bytes);
    }
    static byte[] derive(String password,byte[] salt)throws Exception{
        // UTF-8 NFC, PBKDF2-HMAC-SHA256, one 32-byte block; mirrors iOS CommonCrypto.
        byte[] pass=utf(Normalizer.normalize(password,Normalizer.Form.NFC));
        Mac h=Mac.getInstance("HmacSHA256");h.init(new SecretKeySpec(pass,"HmacSHA256"));
        byte[] v=h.doFinal(concat(salt,new byte[]{0,0,0,1})), out=v.clone(), next=new byte[32];
        for(int i=1;i<600000;i++){
            h.update(v);h.doFinal(next,0);for(int j=0;j<32;j++)out[j]^=next[j];
            byte[] tmp=v;v=next;next=tmp;
        }
        Arrays.fill(pass,(byte)0);return out;
    }
    static final class Material{
        final byte[] key,salt;
        Material(byte[] k,byte[] s){key=k;salt=s;}
        byte[] header(String name){return name.startsWith("lib-")?concat(MAGIC,salt):new byte[0];}
    }
    static byte[] seal(Material m,String name,byte[] plain)throws Exception{
        byte[] nonce=random(12), head=m.header(name);
        Cipher a=Cipher.getInstance("AES/GCM/NoPadding");
        a.init(Cipher.ENCRYPT_MODE,new SecretKeySpec(m.key,"AES"),new GCMParameterSpec(128,nonce));
        a.updateAAD(concat(utf(ROOT+":"+name),head));
        return concat(concat(head,nonce),a.doFinal(plain));
    }
    static byte[] open(Material m,String name,byte[] bytes)throws Exception{
        byte[] head=m.header(name);
        if(bytes.length<head.length+28||!Arrays.equals(head,Arrays.copyOf(bytes,head.length)))throw err("recovery-key");
        try{
            Cipher a=Cipher.getInstance("AES/GCM/NoPadding");
            a.init(Cipher.DECRYPT_MODE,new SecretKeySpec(m.key,"AES"),new GCMParameterSpec(128,bytes,head.length,12));
            a.updateAAD(concat(utf(ROOT+":"+name),head));
            return a.doFinal(bytes,head.length+12,bytes.length-head.length-12);
        }catch(GeneralSecurityException e){throw err("recovery-key");}
    }
    private static byte[] salt(byte[] b)throws Failure{
        if(b.length<52||!Arrays.equals(MAGIC,Arrays.copyOf(b,8)))throw err("format");
        return Arrays.copyOfRange(b,8,24);
    }
    private Material saved(String scope)throws Exception{
        String raw=vault.secret(scope+"|material");if(raw.isEmpty())return null;
        byte[] b=Base64.getDecoder().decode(raw);
        return b.length==48?new Material(Arrays.copyOfRange(b,16,48),Arrays.copyOf(b,16)):null;
    }
    private static boolean safe(String value){return !value.isEmpty()&&!value.equals(".")&&!value.equals("..")&&!value.contains("/")&&!value.contains("\\")&&!value.codePoints().anyMatch(Character::isISOControl);}
    private static String decode(String s)throws Exception{return URLDecoder.decode(s.replace("+","%2B"),"UTF-8");}
    private static List<String> segments(String raw)throws Exception{
        List<String> out=new ArrayList<>();
        for(String x:raw.split("/",-1))if(!x.isEmpty()){
            String d=decode(x);
            if(!safe(d)||utf(d).length>255)throw err("invalid-directory");
            out.add(d);
        }
        return out;
    }
    private static boolean sameOrigin(URI a,URI b){
        return "https".equalsIgnoreCase(b.getScheme())&&a.getHost().equalsIgnoreCase(b.getHost()==null?"":b.getHost())&&port(a)==port(b);
    }
    private static int port(URI u){return u.getPort()<0?443:u.getPort();}
    private static final class Endpoint {
        final URI url; final List<String> parts; final String user,scope;
        Endpoint(String base,String directory,String user)throws Exception{
            if(utf(base).length>2048||utf(user).length>256||user.contains(":")||user.codePoints().anyMatch(Character::isISOControl))throw err("invalid-address");
            URI raw;
            try{raw=URI.create(base.trim().replace(" ","%20"));}catch(IllegalArgumentException e){throw err("invalid-address");}
            String scheme=raw.getScheme()==null?"":raw.getScheme().toLowerCase(Locale.ROOT);
            if(!(scheme.equals("http")||scheme.equals("https"))||raw.getHost()==null||raw.getRawUserInfo()!=null||
               raw.getRawQuery()!=null||raw.getRawFragment()!=null||raw.getPort()==0||raw.getPort()>65535)throw err("invalid-address");
            if(utf(directory).length>1024||directory.contains("://")||directory.contains("?")||directory.contains("#"))throw err("invalid-directory");
            this.parts=segments(raw.getRawPath());
            List<String> d=segments(directory.trim());
            if(d.size()>24)throw err("invalid-directory");
            parts.addAll(d);parts.add(ROOT);
            int chosen=scheme.equals("http")&&raw.getPort()==80?-1:raw.getPort();
            this.url=new URI("https",null,raw.getHost().toLowerCase(Locale.ROOT),chosen,"/"+String.join("/",parts)+"/",null,null);
            this.user=user;
            this.scope="chat-dav|"+hex(sha(utf(url.toASCIIString()+"|"+user)));
        }
    }
    private static final class ResponseData{
        final int code;final URI url;final byte[] data;
        ResponseData(int c,URI u,byte[] d){code=c;url=u;data=d;}
    }
    private static boolean scopedRedirect(URI to,String name)throws Exception{
        if(to.getRawQuery()!=null)return false;
        List<String> s=segments(to.getRawPath());
        int n=s.size();
        return name==null?n>0&&s.get(n-1).equals(ROOT):n>1&&s.get(n-2).equals(ROOT)&&s.get(n-1).equals(name);
    }
    private static boolean cdn(URI u,String method,String name){
        String host=u.getHost().toLowerCase(Locale.ROOT);
        return "GET".equals(method)&&name!=null&&port(u)==443&&host.contains(".")&&!host.endsWith(".local")&&
            !host.matches("[0-9.]+")&&u.getRawQuery()!=null&&!u.getRawQuery().isEmpty();
    }
    private static ResponseData request(Endpoint e,String pass,String method,String name,byte[] body,String header,String value)throws Exception{
        if(name!=null&&!name.matches("(?:(?:lib|probe)-[a-f0-9]{32}|(?:obj|evt)-[a-f0-9]{64})"))throw err("invalid-name");
        URI start=name==null?e.url:e.url.resolve(name), to=start;
        boolean anonymous=false;
        Set<URI> seen=new HashSet<>();
        for(int hop=0;hop<=4;hop++){
            if(!seen.add(to))throw err("redirect");
            Request.Builder q=new Request.Builder().url(to.toASCIIString()).header("Cache-Control","no-cache");
            if(!anonymous){
                if(!e.user.isEmpty()||!pass.isEmpty())q.header("Authorization","Basic "+Base64.getEncoder().encodeToString(utf(e.user+":"+pass)));
                if(header!=null)q.header(header,value);
            }
            RequestBody req=body==null?null:RequestBody.create(method.equals("PROPFIND")?XML:BIN,body);
            try(Response r=HTTP.newCall(q.method(method,req).build()).execute()){
                int c=r.code();
                if(c==301||c==302||c==303||c==307||c==308){
                    String loc=r.header("Location");
                    if(hop==4||loc==null||loc.length()>8192||loc.contains("\\")||(c==303&&!method.equals("GET")))throw err("redirect");
                    URI next;
                    try{next=to.resolve(loc);}catch(IllegalArgumentException ex){throw err("redirect");}
                    if(!"https".equalsIgnoreCase(next.getScheme())||next.getHost()==null||next.getRawUserInfo()!=null||
                       next.getRawFragment()!=null||next.getPort()==0||next.getPort()>65535)throw err("redirect");
                    if(anonymous||!sameOrigin(start,next)){
                        if(!cdn(next,method,name))throw err("redirect");
                        anonymous=true;
                    }else if(!scopedRedirect(next,name))throw err("redirect");
                    to=next;continue;
                }
                if(anonymous&&c!=200)throw err("redirect");
                if(c==401)throw err("auth");
                if(c==403)throw err("permission");
                if(c==507)throw err("quota");
                boolean read=method.equals("GET")&&c==200||method.equals("PROPFIND")&&c==207;
                ResponseBody response=r.body();
                byte[] data=new byte[0];
                if(read&&response!=null){
                    if(response.contentLength()>MAX)throw err("size");
                    data=Transport.limited(response.byteStream(),MAX);
                }
                return new ResponseData(c,to,data);
            }
        }
        throw err("redirect");
    }
    private static ResponseData read(Endpoint e,String pass,String name)throws Exception{return request(e,pass,"GET",name,null,null,null);}
    private static int put(Endpoint e,String pass,String name,byte[] data)throws Exception{return request(e,pass,"PUT",name,data,"If-None-Match","*").code;}
    private static boolean wrote(int code){return code==200||code==201||code==204;}
    private static final class Listing{
        boolean root,other;
        final SortedSet<String> names=new TreeSet<>();
    }
    static Listing parseListing(byte[] data,URI root)throws Exception{
        String xml=new String(data,StandardCharsets.UTF_8);
        if(xml.isEmpty()||xml.indexOf(0)>=0||xml.toUpperCase(Locale.ROOT).matches("(?s).*<!\\s*(DOCTYPE|ENTITY).*"))throw err("format");
        XmlPullParser p=Xml.newPullParser();
        p.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES,true);
        p.setFeature(XmlPullParser.FEATURE_PROCESS_DOCDECL,false);
        p.setInput(new StringReader(xml));
        Listing result=new Listing();
        List<String> parent=segments(root.getRawPath());
        boolean valid=false;int seen=0;String href=null;
        for(int token=p.getEventType();token!=XmlPullParser.END_DOCUMENT;token=p.next()){
            int depth=p.getDepth();
            if(depth>48)throw err("format");
            if(token==XmlPullParser.START_TAG){
                if(depth==1){valid="DAV:".equals(p.getNamespace())&&"multistatus".equals(p.getName());if(!valid)throw err("format");}
                if(depth==2)href=null;
                if(depth==3&&"DAV:".equals(p.getNamespace())&&"href".equals(p.getName())){
                    if(href!=null)throw err("format");href=p.nextText().trim();
                }
            }
            if(token==XmlPullParser.END_TAG&&depth==2&&"DAV:".equals(p.getNamespace())&&"response".equals(p.getName())){
                if(++seen>50000)throw err("format");
                try{
                    if(href==null||href.isEmpty()||href.length()>8192||href.contains("\\"))throw err("format");
                    URI u=root.resolve(href);
                    if(!sameOrigin(root,u)||u.getRawUserInfo()!=null||u.getRawQuery()!=null||u.getRawFragment()!=null)throw err("format");
                    List<String> parts=segments(u.getRawPath());
                    if(parts.equals(parent)){result.root=true;continue;}
                    result.other=true;
                    if(parts.size()==parent.size()+1&&parts.subList(0,parent.size()).equals(parent)&&!u.getRawPath().endsWith("/")){
                        String name=parts.get(parts.size()-1);
                        if(name.matches("evt-[a-f0-9]{64}|lib-[a-f0-9]{32}"))result.names.add(name);
                    }
                }catch(Exception invalid){result.other=true;}
            }
        }
        if(!valid||!result.root)throw err("format");
        return result;
    }
    private static Listing inspect(Endpoint e,String pass)throws Exception{
        ResponseData r=request(e,pass,"PROPFIND",null,utf("<propfind xmlns=\"DAV:\"><prop><resourcetype/></prop></propfind>"),"Depth","1");
        if(r.code==404)return null;
        if(r.code!=207)throw err("not-webdav");
        return parseListing(r.data,r.url);
    }
    private static List<String> markers(Listing p){
        List<String> ids=new ArrayList<>();if(p!=null)for(String name:p.names)if(name.startsWith("lib-"))ids.add(name);return ids;
    }
    private static void writable(Endpoint e,String pass)throws Exception{
        byte[] sentinel=random(16);String name="probe-"+hex(random(16));boolean written=false;
        try{
            written=wrote(put(e,pass,name,sentinel));if(!written)throw err("write");
            ResponseData r=read(e,pass,name);
            if(r.code!=200||!Arrays.equals(r.data,sentinel))throw err("read");
        }finally{
            if(written){int s=request(e,pass,"DELETE",name,null,null,null).code;if(!wrote(s)&&s!=404)throw err("write");}
        }
    }
    private static String first(String a,String b){return a.isEmpty()?b:a;}
    private JSONObject config()throws Exception{return new JSONObject(vault.preferences.getString(CONFIG,"{}"));}
    private String marker(String scope){return vault.preferences.getString(scope+"|marker","");}
    private static void checkRecovery(String value)throws Failure{
        if(value.trim().isEmpty()||value.codePointCount(0,value.length())<12)throw err("recovery-length");
    }
    private synchronized JSONObject connect(JSONObject q)throws Exception{
        String base=q.getString("base"), directory=q.optString("directory"), user=q.getString("user");
        String pass=q.optString("password"), recovery=q.optString("recovery");
        if(utf(pass).length>4096||utf(recovery).length>1024||pass.codePoints().anyMatch(Character::isISOControl)||
           recovery.codePoints().anyMatch(Character::isISOControl))throw err("invalid-address");
        Endpoint e=new Endpoint(base,directory,user);
        JSONObject prior=config();String old=prior.optString("scope"), expected=q.optString("replacingScope");
        Material fallback=null;
        if(!expected.isEmpty()){
            if(!expected.equals(old)||!user.equals(prior.optString("user")))throw err("not-configured");
            Endpoint from=new Endpoint(prior.getString("base"),prior.optString("directory"),user);
            String reused=vault.secret(old+"|pass");
            if(pass.isEmpty()&&!reused.isEmpty()&&!sameOrigin(from.url,e.url)&&!q.optBoolean("reuseOnNewOrigin"))throw err("confirm-new-host");
            pass=first(pass,first(vault.secret(e.scope+"|pass"),reused));
            recovery=first(recovery,first(vault.secret(e.scope+"|recovery"),vault.secret(old+"|recovery")));
            fallback=saved(old);
        }else{
            pass=first(pass,vault.secret(e.scope+"|pass"));
        }
        String bound=marker(e.scope);
        Listing list=inspect(e,pass);
        if(list==null){
            if(!bound.isEmpty())throw err("journal-no-library");
            checkRecovery(recovery);
            int c=request(e,pass,"MKCOL",null,null,null,null).code;
            if(c==404||c==409)throw err("directory-not-found");
            if(!wrote(c)&&c!=405)throw err("folder");
            list=inspect(e,pass);
        }
        if(list==null)throw err("journal-no-library");
        List<String> markers=markers(list);
        if(markers.size()>1)throw err("journal-multiple");
        String id;Material m;boolean remote=!markers.isEmpty();
        if(remote){
            id=markers.get(0);
            if(!bound.isEmpty()&&!bound.equals(id))throw err("state-missing");
            ResponseData raw=read(e,pass,id);if(raw.code!=200)throw err("read");
            byte[] salt=salt(raw.data);
            m=saved(e.scope);
            if(!recovery.isEmpty())m=new Material(derive(recovery,salt),salt);
            else if(m==null||!Arrays.equals(salt,m.salt))m=fallback;
            if(m==null||!Arrays.equals(salt,m.salt))throw err("recovery-key");
            if(!Arrays.equals(open(m,id,raw.data),utf(id)))throw err("format");
            writable(e,pass);
        }else{
            if(!bound.isEmpty())throw err("journal-no-library");
            if(list.other)throw err("journal-nonempty");
            checkRecovery(recovery);writable(e,pass);
            byte[] salt=random(16);m=new Material(derive(recovery,salt),salt);
            Listing recheck=inspect(e,pass);
            if(recheck==null||recheck.other)throw err("publish-unconfirmed");
            id="lib-"+hex(random(16));byte[] data=seal(m,id,utf(id));
            int c=put(e,pass,id,data);if(!wrote(c)&&c!=412)throw err("write");
            ResponseData r=read(e,pass,id);
            if(r.code!=200||!Arrays.equals(r.data,data))throw err("publish-unconfirmed");
            List<String> confirmed=markers(inspect(e,pass));
            if(confirmed.size()>1)throw err("journal-multiple");
            if(!confirmed.equals(Collections.singletonList(id)))throw err("publish-unconfirmed");
        }
        vault.davSecret(e.scope+"|material",Base64.getEncoder().encodeToString(concat(m.salt,m.key)));
        vault.davSecret(e.scope+"|pass",pass);
        vault.davSecret(e.scope+"|recovery",recovery);
        if(!vault.preferences.edit().putString(e.scope+"|marker",id).putString(CONFIG,obj(
           "base",base,"directory",directory,"user",user,"scope",e.scope,"journal",true).toString()).commit())throw err("keychain");
        return obj("scope",e.scope,"journal",true,"remote",remote);
    }
    Object run(String op,JSONObject q)throws Exception{
        if(op.equals("chatSyncConnect"))return connect(q);
        JSONObject cfg=config();String scope=cfg.optString("scope");
        if(op.equals("chatSyncConfig")){
            if(!scope.isEmpty()){cfg.put("hasPassword",!vault.secret(scope+"|pass").isEmpty());cfg.put("hasRecovery",!vault.secret(scope+"|recovery").isEmpty());}
            return cfg;
        }
        if(scope.isEmpty()||!scope.equals(q.optString("scope")))throw err("not-configured");
        if(op.equals("chatSyncReveal")){
            String field=q.optString("field");
            if(!field.equals("password")&&!field.equals("recovery"))throw err("format");
            return vault.secret(scope+(field.equals("password")?"|pass":"|recovery"));
        }
        Endpoint e=new Endpoint(cfg.getString("base"),cfg.optString("directory"),cfg.getString("user"));
        Material m=saved(scope);String id=marker(scope),pass=vault.secret(scope+"|pass");
        if(!scope.equals(e.scope)||m==null||id.isEmpty())throw err("not-configured");
        if(op.equals("chatSyncJournalList")){
            Listing l=inspect(e,pass);List<String> ids=markers(l);
            if(ids.size()>1)throw err("journal-multiple");
            if(!ids.equals(Collections.singletonList(id)))throw err("journal-no-library");
            ResponseData raw=read(e,pass,id);
            if(raw.code!=200)throw err("read");
            if(!Arrays.equals(open(m,id,raw.data),utf(id)))throw err("format");
            JSONArray out=new JSONArray();for(String n:l.names)if(n.startsWith("evt-"))out.put(n);return out;
        }
        if(op.equals("chatSyncJournalTag")||op.equals("chatSyncObjectName")){
            boolean tag=op.equals("chatSyncJournalTag");
            return (tag?"":"obj-")+hex(mac(m.key,concat(utf(tag?"journal-event:":"object-id:"),payload(q))));
        }
        String name=q.optString("name");
        if(!name.matches("(evt|obj)-[a-f0-9]{64}")||q.has("etag"))throw err("invalid-name");
        if(op.equals("chatSyncGet")){
            ResponseData r=read(e,pass,name);
            if(r.code==404)return obj("code",404);
            if(r.code!=200)throw err("read");
            byte[] plain;
            try{plain=open(m,name,r.data);}
            catch(Failure failure){
                if(name.startsWith("evt-")&&"dav-recovery-key".equals(failure.getMessage()))return obj("code",200,"eventCorrupt",true);
                throw failure;
            }
            return obj("code",200,"body",Base64.getEncoder().encodeToString(plain));
        }
        if(!op.equals("chatSyncPut"))throw err("format");
        byte[] plain=payload(q);boolean tag=name.startsWith("evt-");
        if(tag&&plain.length>12*1024||!name.equals((tag?"evt-":"obj-")+hex(mac(m.key,concat(utf(tag?"journal-event:":"object-id:"),plain)))))throw err("format");
        ResponseData past=read(e,pass,name);
        if(past.code==200){if(!Arrays.equals(open(m,name,past.data),plain))throw err("format");return obj("code",204);}
        if(past.code!=404)throw err("read");
        int code=put(e,pass,name,seal(m,name,plain));
        if(!wrote(code)&&code!=412)throw err("write");
        ResponseData verified=read(e,pass,name);
        if(verified.code!=200||!Arrays.equals(open(m,name,verified.data),plain))throw err("publish-unconfirmed");
        return obj("code",code);
    }
    private static byte[] payload(JSONObject q)throws Exception{
        String s=q.getString("body");
        if(s.length()>=MAX*4/3)throw err("size");
        try{return Base64.getDecoder().decode(s);}catch(IllegalArgumentException e){throw err("format");}
    }
}
