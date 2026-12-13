package top.sushuheng.seekdeck;
import android.graphics.*;
import android.graphics.pdf.PdfRenderer;
import android.os.ParcelFileDescriptor;
import android.util.Base64;
import android.webkit.CookieManager;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static top.sushuheng.seekdeck.Transport.*;

final class Features {
    static Object catalog(Vault v,JSONObject q,boolean probe)throws Exception{
        JSONObject c=v.config(q.getString("id"));String id=c.getString("id"),fmt=c.getString("format"),key=v.secret(id);
        String action=fmt.equals("messages")?"messages":fmt.equals("responses")?"responses":"chat/completions";
        boolean pricingOnly=q.optBoolean("pricingOnly");
        if(pricingOnly&&(probe||!c.optString("kind").equals("magpie")||key.isEmpty()||!(q.opt("epoch") instanceof String)||!v.epoch.equals(q.opt("epoch"))))throw new IOException();
        String pricingEpoch=v.epoch;
        if(id.equals("deepseek")&&key.isEmpty())throw new Exception("connection-key-required");
        String url=id.equals("deepseek")?Vault.OFFICIAL+(probe?"/anthropic/v1/messages":"/models"):route(c,probe?action:"models");
        HttpURLConnection h=http(url,probe?"POST":"GET");
        auth(h,key,!pricingOnly&&fmt.equals("messages")&&(probe||!id.equals("deepseek")));
        if(probe){
            String model=q.getString("modelId");if(!model.matches("[a-zA-Z0-9][a-zA-Z0-9._/+:@-]{0,159}"))throw new IOException();
            JSONArray messages=new JSONArray().put(obj("role","user","content","Reply OK."));
            json(h,fmt.equals("responses")?obj("model",model,"max_output_tokens",24,"input","Reply OK."):
                obj("model",model,fmt.equals("messages")?"max_tokens":"max_completion_tokens",24,"messages",messages));
            JSONObject out=readObject(h,2500000);if(!out.has("choices")&&!out.has("content")&&!out.has("output"))throw new IOException();return obj("verified",true);
        }
        JSONObject out=readObject(h,2500000);JSONArray raw=out.optJSONArray("data");
        if(raw==null)raw=out.optJSONArray("models");if(raw==null)throw new IOException();
        if(pricingOnly){
            if(!pricingEpoch.equals(v.epoch)||!v.config(id).toString().equals(c.toString())||!key.equals(v.secret(id)))throw new IOException();
            JSONArray priced=new JSONArray();
            for(int i=0;i<raw.length()&&i<3000;i++){
                JSONObject row=raw.optJSONObject(i);
                if(row==null||row.optString("lifecycle").equals("retired"))continue;
                String model=row.optString("id"); JSONObject input=row.optJSONObject("pricing");
                if(!model.matches("[a-zA-Z0-9][a-zA-Z0-9._/+:@-]{0,159}")||input==null)continue;
                JSONObject rates=new JSONObject();
                for(String field:new String[]{"prompt","completion","input_cache_read","input_cache_write","input_cache_write_1h"}){
                    Object amount=input.opt(field);
                    if(amount instanceof String&&((String)amount).length()<=40)rates.put(field,amount);
                    else if(amount instanceof Number){
                        double value=((Number)amount).doubleValue();
                        if(value>=0 && value<=0.1)rates.put(field,value);
                    }
                }
                priced.put(obj("id",model,"gatewayPricing",rates));
            }
            return obj("models",priced);
        }
        return obj("models",models(raw));
    }
    static JSONArray models(JSONArray raw)throws Exception{
        JSONArray out=new JSONArray();HashSet<String> seen=new HashSet<>();
        for(int i=0;i<raw.length()&&i<3000;i++){
            JSONObject row=raw.optJSONObject(i);if(row==null||row.optString("lifecycle").equals("retired"))continue;
            String model=row.optString("id",row.optString("name"));
            if(!model.matches("[a-zA-Z0-9][a-zA-Z0-9._/+:@-]{0,159}")||!seen.add(model))continue;
            JSONObject m=obj("id",model,"label",row.optString("display_name",row.optString("name",model)));
            JSONArray efforts=row.optJSONArray("supported_reasoning_efforts");if(efforts==null)efforts=row.optJSONArray("supported_reasoning_levels");
            if(efforts!=null){
                JSONArray clean=new JSONArray();
                for(int j=0;j<efforts.length()&&j<30;j++){JSONObject x=efforts.optJSONObject(j);String e=x==null?efforts.optString(j):x.optString("effort");
                    if(e.matches("off|none|disabled|minimal|low|medium|high|xhigh|max"))clean.put(e);}
                if(clean.length()>0)m.put("efforts",clean);
            }
            for(String k:new String[]{"context_length","context_window","context_limit"})if(row.optInt(k)>0){m.put("contextLimit",row.optInt(k));break;}
            if(row.has("supports_vision"))m.put("supportsVision",row.optBoolean("supports_vision"));
            out.put(m);
        }
        return out;
    }
    static Object join(MainActivity ui,JSONObject q)throws Exception{
        String raw=q.getString("base");String origin=origin(raw),p=q.getString("password");
        String path=new URI(base(raw)).getPath();
        if(!path.matches("|/|/join|/v1")||p.isEmpty()||p.length()>4096)throw new Exception("magpie-join-address");
        HttpURLConnection h=http(origin+"/v1/magpie/join","POST");
        h.setRequestProperty("User-Agent","ShuHengChat/0.1.9 (Android)");
        json(h,obj("password",p,"name","书蘅Chat-"+android.os.Build.MODEL));
        int status=h.getResponseCode();
        if(status!=200&&status!=201){h.disconnect();throw new Exception(status==401||status==403?"magpie-join-forbidden":"magpie-join-unavailable");}
        List<String> cookies=new ArrayList<>();
        for(Map.Entry<String,List<String>> e:h.getHeaderFields().entrySet())if(e.getKey()!=null&&e.getKey().equalsIgnoreCase("Set-Cookie"))cookies.addAll(e.getValue());
        String key=readObject(h,128000).optString("key");
        if(!key.matches("sk-magpie-[!-~]{1,502}"))throw new Exception("magpie-join-response");
        String format="completions";try{format=ui.vault.config("magpie").getString("format");}catch(Exception ignored){}
        JSONObject conn=ui.vault.save(obj("kind","magpie","base",origin,"label","Magpie","format",format,"secret",key));
        ui.handler.post(()->{CookieManager cm=CookieManager.getInstance();for(String cookie:cookies)cm.setCookie(origin,cookie);cm.flush();});
        ui.event(obj("type","status","status",ui.vault.status()));return conn;
    }
    static Object imageModels(Vault v)throws Exception{
        JSONObject c=v.config("magpie");
        HttpURLConnection h=http(route(c,"models")+"?kind=image","GET");auth(h,v.secret("magpie"),false);
        JSONArray data=readObject(h,2000000).optJSONArray("data");return data==null?new JSONArray():models(data);
    }
    static final class Picture {
        final byte[] bytes;final String mime,ext;final int width,height;
        Picture(byte[] b)throws Exception{
            BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(b,0,b.length,opts);
            if(opts.outWidth<1||opts.outHeight<1||opts.outWidth>8192||opts.outHeight>8192)throw new IOException();
            mime=opts.outMimeType;
            if(mime==null||!mime.matches("image/(png|jpeg|webp|gif)"))throw new IOException();
            ext=mime.equals("image/jpeg")?"jpg":mime.substring(6);width=opts.outWidth;height=opts.outHeight;bytes=b;
        }
        static Picture url(String u)throws Exception{
            if(!u.startsWith("data:image/")||u.length()>14_000_000||u.indexOf(";base64,")<0)throw new IOException();
            Picture p=new Picture(Base64.decode(u.substring(u.indexOf(',')+1),Base64.NO_WRAP));
            if(!u.startsWith("data:"+p.mime+";base64,"))throw new IOException();
            return p;
        }
        JSONObject value(){return obj("dataUrl","data:"+mime+";base64,"+Base64.encodeToString(bytes,Base64.NO_WRAP),"width",width,"height",height);}
    }
    static Object imageRun(Vault v,JSONObject in)throws Exception{
        JSONObject c=v.config("magpie");String key=v.secret("magpie");if(key.isEmpty())throw new Exception("image-not-configured");
        String prompt=in.getString("prompt").trim(),model=in.optString("model","codex/gpt-image-2");int n=in.optInt("n");
        if(prompt.isEmpty()||prompt.length()>20000||n<1||n>4||!model.matches("[a-zA-Z0-9][a-zA-Z0-9._/+:@-]{0,159}"))throw new Exception("image-invalid");
        Picture source=in.has("source")?Picture.url(in.getString("source")):null,mask=in.has("mask")?Picture.url(in.getString("mask")):null;
        if(mask!=null&&(source==null||!mask.ext.equals("png")||source.width!=mask.width||source.height!=mask.height))throw new Exception("image-invalid-mask");
        JSONObject fields=obj("model",model,"prompt",prompt,"response_format","b64_json","n",n);
        if(in.optString("size").matches("auto|[0-9]{2,4}x[0-9]{2,4}"))fields.put("size",in.optString("size"));
        if(in.optString("background").matches("transparent|opaque"))fields.put("background",in.optString("background"));
        if(!model.startsWith("codex/")&&in.optString("complexity").matches("low|medium|high"))fields.put("complexity",in.optString("complexity"));
        JSONArray region=in.optJSONArray("region");
        if(region!=null&&mask!=null&&region.length()==4)
            fields.put("prompt",prompt+"\n\nApply edits only inside the supplied alpha mask. Bounding box in percent (left, top, right, bottom): "+
                region.optInt(0)/10.0+", "+region.optInt(1)/10.0+", "+region.optInt(2)/10.0+", "+region.optInt(3)/10.0+". Preserve all unmasked content.");
        HttpURLConnection h=http(route(c,source==null?"images/generations":"images/edits"),"POST");
        auth(h,key,false);h.setReadTimeout(360000);
        if(source==null)json(h,fields);
        else{
            String b="ShuHengChat-"+UUID.randomUUID();ByteArrayOutputStream stream=new ByteArrayOutputStream();
            Iterator<String> keys=fields.keys();
            while(keys.hasNext()){String k=keys.next();part(stream,"--"+b+"\r\nContent-Disposition: form-data; name=\""+k+"\"\r\n\r\n"+fields.get(k)+"\r\n");}
            picturePart(stream,b,"image",source);if(mask!=null)picturePart(stream,b,"mask",mask);
            part(stream,"--"+b+"--\r\n");write(h,stream.toByteArray(),"multipart/form-data; boundary="+b);
        }
        JSONObject raw=readObject(h,32000000);JSONArray result=raw.optJSONArray("data");if(result==null)throw new Exception("image-result-unavailable");
        JSONArray images=new JSONArray();
        for(int i=0;i<result.length()&&i<4;i++)try{
            JSONObject item=result.getJSONObject(i);
            Picture p=item.has("b64_json")?new Picture(Base64.decode(item.getString("b64_json"),Base64.NO_WRAP)):Picture.url(item.getString("url"));
            images.put(p.value());
        }catch(Exception ignored){}
        if(images.length()==0)throw new Exception("image-result-unavailable");
        return obj("images",images,"partial",images.length()!=n,"unavailableImages",images.length()!=result.length(),"usage",raw.optJSONObject("usage"));
    }
    private static void part(ByteArrayOutputStream out,String text)throws IOException{out.write(text.getBytes(StandardCharsets.UTF_8));}
    private static void picturePart(ByteArrayOutputStream out,String boundary,String name,Picture p)throws IOException{
        part(out,"--"+boundary+"\r\nContent-Disposition: form-data; name=\""+name+"\"; filename=\""+name+"."+p.ext+"\"\r\nContent-Type: "+p.mime+"\r\n\r\n");
        out.write(p.bytes);part(out,"\r\n");
    }
    static Object pricing(String source)throws Exception{
        String url;
        switch(source){
            case "deepseek":url="https://api-docs.deepseek.com/zh-cn/quick_start/pricing/";break;
            case "deepseek-usd":url="https://api-docs.deepseek.com/quick_start/pricing/";break;
            case "openrouter":url="https://openrouter.ai/api/v1/models";break;
            case "openai":url="https://developers.openai.com/api/docs/pricing.md";break;
            case "anthropic":url="https://platform.claude.com/docs/en/about-claude/pricing";break;
            case "gemini":url="https://ai.google.dev/gemini-api/docs/pricing.md";break;
            case "minimax":url="https://platform.minimax.io/docs/pricing/overview";break;
            case "glm":url="https://docs.z.ai/guides/overview/pricing";break;
            case "qwen":url="https://help.aliyun.com/zh/model-studio/qwen3-6-flash";break;
            default:throw new IOException();
        }
        HttpURLConnection h=http(url,"GET");
        try{if(h.getResponseCode()!=200)throw new IOException();return new String(limited(h.getInputStream(),6000000),StandardCharsets.UTF_8);}
        finally{h.disconnect();}
    }
    static Object vision(MainActivity ui,JSONObject q)throws Exception{
        String raw=q.getString("body"),kind=q.getString("kind");
        if(kind.equals("imageOCR"))return obj("text",LocalImageOcr.recognize(raw));
        if(raw.length()>17_000_000)throw new IOException();
        byte[] data=Base64.decode(raw,Base64.NO_WRAP);
        int budget=Math.max(1,Math.min(10_000_000,q.optInt("charBudget",4_000_000)));
        JSONArray pages=new JSONArray();
        if(kind.equals("image")){
            BitmapFactory.Options opts=new BitmapFactory.Options();opts.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(data,0,data.length,opts);
            if(opts.outWidth<1||opts.outHeight<1)throw new IOException();
            opts.inJustDecodeBounds=false;opts.inSampleSize=1;
            while(Math.max(opts.outWidth,opts.outHeight)/opts.inSampleSize>2048)opts.inSampleSize*=2;
            Bitmap image=BitmapFactory.decodeByteArray(data,0,data.length,opts);if(image==null)throw new IOException();
            pages.put(encode(image));image.recycle();
        }else if(kind.equals("pdf")){
            File f=File.createTempFile("pdf-",".pdf",ui.getCacheDir());
            try{
                try(OutputStream out=new FileOutputStream(f)){out.write(data);}
                try(PdfRenderer pdf=new PdfRenderer(ParcelFileDescriptor.open(f,ParcelFileDescriptor.MODE_READ_ONLY))){
                    int n=pdf.getPageCount(),cap=Math.min(q.optInt("pageBudget",8),8);
                    if(n>cap)return obj("error","pdfSplit");
                    for(int idx=0;idx<n;idx++)try(PdfRenderer.Page page=pdf.openPage(idx)){
                        float ratio=Math.min(2f,1440f/Math.max(page.getWidth(),page.getHeight()));
                        Bitmap img=Bitmap.createBitmap(Math.max(1,(int)(page.getWidth()*ratio)),Math.max(1,(int)(page.getHeight()*ratio)),Bitmap.Config.ARGB_8888);
                        img.eraseColor(Color.WHITE);page.render(img,null,null,PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY);pages.put(encode(img));img.recycle();
                    }
                }
            }finally{f.delete();}
        }else return obj("error","pdfNoText");
        int used=0;for(int i=0;i<pages.length();i++)used+=pages.getString(i).length();
        if(used>budget)return obj("error","pdfSplit");
        return obj("images",pages);
    }
    static String encode(Bitmap image){
        ByteArrayOutputStream out=new ByteArrayOutputStream();image.compress(Bitmap.CompressFormat.JPEG,82,out);
        return Base64.encodeToString(out.toByteArray(),Base64.NO_WRAP);
    }
}
