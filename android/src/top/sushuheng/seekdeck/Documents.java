package top.sushuheng.seekdeck;
import android.graphics.pdf.PdfRenderer;
import android.os.*;
import android.util.Base64;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.*;
import static top.sushuheng.seekdeck.Transport.*;
final class Documents {
    static final String LIGHT="https://mineru.net/api/v1/agent/parse/";
    static final String PRECISE="https://mineru.net/api/v4/";
    static final String STORE="mineru.oss-cn-shanghai.aliyuncs.com";
    File file;
    String id;
    int count, expected;
    volatile boolean cancelled,busy;
    synchronized boolean stage(MainActivity ui,JSONObject q)throws Exception{
        int size=q.optInt("size");String ref=q.optString("id");
        if(!valid(ref)||size<1||size>200000000||busy||file!=null)return false;
        file=File.createTempFile("mineru-",".part",ui.getCacheDir());id=ref;count=0;expected=size;cancelled=false;
        return true;
    }
    synchronized boolean append(JSONObject q)throws Exception{
        if(file==null||busy||!q.optString("id").equals(id)||count!=q.optInt("offset",-1))return false;
        String body=q.optString("body");if(body.isEmpty()||body.length()>1048576)return false;
        byte[] b=Base64.decode(body,Base64.NO_WRAP);
        if(count+b.length>expected)return false;
        try(FileOutputStream out=new FileOutputStream(file,true)){out.write(b);}count+=b.length;return true;
    }
    synchronized void cancel(String target){if(target.equals(id)){cancelled=true;if(!busy)clear();}}
    private synchronized void clear(){if(file!=null)file.delete();file=null;busy=false;id=null;count=0;}
    Object run(MainActivity ui,JSONObject q){
        boolean precise=q.optString("mode").equals("precise");
        final String ext=q.optString("extension"), token;
        try{token=precise?ui.vault.secret("mineru"):"";}catch(Exception e){return obj("error","tokenRequired");}
        if(precise&&token.isEmpty())return obj("error","tokenRequired");
        if(!ext.matches(precise?"pdf|docx|pptx|xlsx|xls|doc|ppt":"pdf|docx|pptx|xlsx|xls"))return obj("error","invalid");
        final File source;
        synchronized(this){
            if(busy||!q.optString("id").equals(id)||count!=expected||file==null)return obj("error","stagingFailed");
            source=file;busy=true;
        }
        try{
            if(!precise&&source.length()>10000000)return obj("error","tooLarge");
            if(ext.equals("pdf"))try(PdfRenderer pdf=new PdfRenderer(ParcelFileDescriptor.open(source,ParcelFileDescriptor.MODE_READ_ONLY))){
                if(pdf.getPageCount()>(precise?600:20))return obj("error",precise?"precisePages":"tooManyPages");
            }
            if(cancelled)return obj("error","cancelled");
            return obj("markdown",precise?precise(source,ext,token):light(source,ext));
        }catch(Exception e){
            String m=e.getMessage();
            return obj("error",cancelled?"cancelled":m!=null&&m.matches("uploadFailed|submitFailed|pollFailed|processingFailed|timedOut|noText|resultFailed|tokenRejected|resultTooLarge")?m:"unavailable");
        }finally{clear();}
    }
    private String url(String val,boolean upload)throws Exception{
        URI u=new URI(val);
        if(!"https".equals(u.getScheme())||u.getRawUserInfo()!=null||u.getFragment()!=null||u.getPort()!=-1||
           !(STORE.equals(u.getHost())||(!upload&&"cdn-mineru.openxlab.org.cn".equals(u.getHost()))))throw new Exception(upload?"uploadFailed":"resultFailed");
        return val;
    }
    private JSONObject api(String url,JSONObject payload,String token)throws Exception{
        if(cancelled)throw new InterruptedIOException();
        HttpURLConnection h=http(url,payload==null?"GET":"POST");h.setReadTimeout(25000);auth(h,token,false);
        if(payload!=null)json(h,payload);
        JSONObject r=readObject(h,256000);if(r.optInt("code",999)!=0)throw new Exception("submitFailed");
        return r.getJSONObject("data");
    }
    private void upload(String endpoint,File source,boolean light)throws Exception{
        if(cancelled)throw new InterruptedIOException();
        HttpURLConnection h=http(url(endpoint,true),"PUT");h.setReadTimeout(90000);
        h.setDoOutput(true);h.setFixedLengthStreamingMode(source.length());
        // Vendor's lighting upload signature expects application/octet-stream; never attach a bearer token.
        if(light)h.setRequestProperty("Content-Type","application/octet-stream");
        try{
            try(OutputStream out=h.getOutputStream();InputStream in=new FileInputStream(source)){
                byte[] b=new byte[65536];int n;while((n=in.read(b))!=-1){if(cancelled)throw new InterruptedIOException();out.write(b,0,n);}
            }
            int code=h.getResponseCode();if(code<200||code>=300)throw new Exception("uploadFailed");
        }finally{h.disconnect();}
    }
    private byte[] read(String endpoint,int max)throws Exception{
        HttpURLConnection h=http(url(endpoint,false),"GET");
        try{if(h.getResponseCode()!=200||cancelled)throw new Exception("resultFailed");return limited(h.getInputStream(),max);}
        finally{h.disconnect();}
    }
    private String text(byte[] data)throws Exception{
        String t=new String(data,StandardCharsets.UTF_8).trim();if(t.isEmpty())throw new Exception("noText");return t;
    }
    private String ref(String s)throws Exception{if(!s.matches("[A-Za-z0-9_-]{1,128}"))throw new Exception("submitFailed");return s;}
    private String light(File f,String ext)throws Exception{
        JSONObject start=api(LIGHT+"file",obj("file_name",UUID.randomUUID()+"."+ext,"language","ch","is_ocr",true),"");
        String id=ref(start.getString("task_id"));upload(start.getString("file_url"),f,true);
        for(int i=0;i<75&&!cancelled;i++){
            Thread.sleep(3000);JSONObject job=api(LIGHT+id,null,"");
            switch(job.optString("state")){
                case "done":return text(read(job.getString("markdown_url"),480000));
                case "failed":throw new Exception("processingFailed");
                case "waiting-file":if(i>=20)throw new Exception("uploadFailed");break;
            }
        }
        throw new Exception("timedOut");
    }
    private String precise(File f,String ext,String token)throws Exception{
        String key=UUID.randomUUID().toString(),name=key+"."+ext;
        JSONObject start=api(PRECISE+"file-urls/batch",obj("files",new JSONArray().put(obj("name",name,"data_id",key)),"model_version","vlm","language","ch"),token);
        String id=ref(start.getString("batch_id"));upload(start.getJSONArray("file_urls").getString(0),f,false);
        for(int i=0;i<72&&!cancelled;i++){
            Thread.sleep(4000);JSONArray jobs=api(PRECISE+"extract-results/batch/"+id,null,token).getJSONArray("extract_result");
            for(int j=0;j<jobs.length();j++){
                JSONObject job=jobs.getJSONObject(j);
                if(!key.equals(job.optString("data_id"))&&!name.equals(job.optString("file_name")))continue;
                switch(job.optString("state")){
                    case "done":return zipText(read(job.getString("full_zip_url"),30000000));
                    case "failed":throw new Exception("processingFailed");
                }
            }
        }
        throw new Exception("timedOut");
    }
    private String zipText(byte[] bytes)throws Exception{
        try(ZipInputStream zip=new ZipInputStream(new ByteArrayInputStream(bytes))){
            int count=0, expanded=0;ZipEntry entry;String first=null;
            while((entry=zip.getNextEntry())!=null){
                if(++count>500)throw new Exception("resultTooLarge");
                String name=entry.getName();boolean md=!entry.isDirectory()&&name.toLowerCase(Locale.ROOT).endsWith(".md");
                ByteArrayOutputStream out=md?new ByteArrayOutputStream():null;
                byte[] buf=new byte[16384];int n;while((n=zip.read(buf))!=-1){
                    expanded+=n;if(expanded>50000000||(md&&out.size()+n>480000))throw new Exception("resultTooLarge");
                    if(md)out.write(buf,0,n);
                }
                if(md){String val=text(out.toByteArray());if(name.equals("full.md")||name.endsWith("/full.md"))return val;if(first==null)first=val;}
            }
            if(first!=null)return first;
        }
        throw new Exception("noText");
    }
}
