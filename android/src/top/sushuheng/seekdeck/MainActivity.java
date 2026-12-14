package top.sushuheng.seekdeck;
import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.location.*;
import android.net.Uri;
import android.os.*;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import androidx.webkit.JavaScriptReplyProxy;
import org.json.*;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public final class MainActivity extends Activity {
    static final String HOST="appassets.androidplatform.net", ORIGIN="https://"+HOST, PAGE=ORIGIN+"/index.html";
    FrameLayout root;
    WebView web,preview;
    FrameLayout previewSurface;
    ImageButton previewGrip;
    android.graphics.drawable.GradientDrawable gripMaterial;
    LaunchOverlay launch;
    boolean webPainted, pageCommitted, pageFailed, returning, needsResumeProbe;
    long paintTicket;
    static final String UI_READY="window.seekDeckAndroidChatReady === true";
    JavaScriptReplyProxy port;
    Vault vault;
    ChatDav chatDav;
    AttachmentPicker attachmentPicker;
    DiagnosticLog diagnostics;
    final Documents documents=new Documents();
    boolean resumed,downloadBusy;
    ValueCallback<Uri[]> files;
    PermissionRequest mic;
    String previewId,previewSource,previewToken;
    private String floatingId;
    private android.graphics.RectF floatingFrame;
    private final List<android.graphics.RectF> floatingControls=new ArrayList<>();
    private boolean floatingModal;
    private int appCanvas(){return backgroundColor(vault.preferences.getString("appearance","system"));}
    private void clearFloating(String id){
        if(floatingId==null||id!=null&&!floatingId.equals(id))return;
        floatingId=null;floatingFrame=null;floatingControls.clear();floatingModal=false;
        if(web!=null)web.setBackgroundColor(appCanvas());
    }
    private boolean routedToPreview(MotionEvent event){
        if(floatingFrame==null||floatingModal||previewSurface==null||!previewSurface.isShown())return false;
        final float x=event.getX(),y=event.getY();
        if(!floatingFrame.contains(x,y))return false;
        for(android.graphics.RectF button:floatingControls)if(button.contains(x,y))return false;
        return true;
    }
    private boolean applyFloating(JSONObject q,String id,float d,int x,int y,int w,int h){
        if(!q.optBoolean("floating",false)){
            clearFloating(null);
            previewSurface.bringToFront();
            if(launch.getVisibility()==View.VISIBLE)launch.bringToFront();
            placeGrip(q.optString("gripLabel","Back"),d);
            return true;
        }
        if(previewToken==null||!previewToken.equals(q.optString("token")))return false;
        JSONArray nodes=q.optJSONArray("controls");
        if(nodes==null||(nodes.length()!=1&&nodes.length()!=3))return false;
        List<android.graphics.RectF> fresh=new ArrayList<>();
        for(int i=0;i<nodes.length();i++){
            JSONObject item=nodes.optJSONObject(i);if(item==null)return false;
            float l=(float)(item.optDouble("x")*d), t=(float)(item.optDouble("y")*d),
                cw=(float)(item.optDouble("width")*d),ch=(float)(item.optDouble("height")*d);
            if(!Float.isFinite(l)||!Float.isFinite(t)||!Float.isFinite(cw)||!Float.isFinite(ch)||
                l<0||t<0||cw<=0||ch<=0||cw>500*d||ch>100*d||l+cw>web.getWidth()+2*d||t+ch>web.getHeight()+2*d)return false;
            fresh.add(new android.graphics.RectF(l,t,l+cw,t+ch));
        }
        if(previewGrip!=null){previewSurface.removeView(previewGrip);previewGrip=null;gripMaterial=null;}
        floatingId=id;floatingFrame=new android.graphics.RectF(x,y,x+w,y+h);
        floatingControls.clear();floatingControls.addAll(fresh);floatingModal=q.optBoolean("intercept",false);
        web.setBackgroundColor(Color.TRANSPARENT);
        web.bringToFront();
        if(launch.getVisibility()==View.VISIBLE)launch.bringToFront();
        return true;
    }
    private java.util.concurrent.FutureTask<String> publicReader;
    private String publicReaderTicket;

    private void cancelPublicReader(String ticket) {
        if(publicReader==null||(ticket!=null&&!ticket.equals(publicReaderTicket)))return;
        final java.util.concurrent.FutureTask<String> reader=publicReader;
        publicReader=null;publicReaderTicket=null;
        reader.cancel(true);
    }

    private void readPublic(JSONObject q,Reply reply) {
        final String ticket=q.optString("ticket"),url=q.optString("url");
        if(!resumed||publicReader!=null||!ticket.matches("[0-9a-f]{24}")){reply.ok(false);return;}
        final java.util.concurrent.FutureTask<String> task=new java.util.concurrent.FutureTask<String>(() -> PublicReader.read(url)){
            @Override protected void done(){
                handler.post(()->{
                    if(publicReader!=this){reply.ok(false);return;}
                    publicReader=null;publicReaderTicket=null;
                    try{String text=get();reply.ok(text==null?false:text);}
                    catch(Exception ignored){reply.ok(false);}
                });
            }
        };
        publicReader=task;publicReaderTicket=ticket;
        try{Transport.pool.execute(task);}
        catch(java.util.concurrent.RejectedExecutionException ignored){cancelPublicReader(ticket);}
    }
    final Map<String,Tab> parked=new HashMap<>();
    private final class Tab {
        final WebView view=preview;
        final FrameLayout surface=previewSurface;
        final ImageButton grip=previewGrip;
        final android.graphics.drawable.GradientDrawable material=gripMaterial;
        final String id=previewId,source=previewSource,token=previewToken;
        void use(){
            preview=view;previewSurface=surface;previewGrip=grip;gripMaterial=material;
            previewId=id;previewSource=source;previewToken=token;
        }
        void discard(){root.removeView(surface);surface.removeAllViews();view.destroy();}
    }
    int cornerLocation;
    final Handler handler=new Handler(Looper.getMainLooper());
    static JSONObject o(Object... args){return Transport.obj(args);}
    static final Object NIL=JSONObject.NULL;
    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        vault=new Vault(this);
        chatDav=new ChatDav(vault);
        attachmentPicker=new AttachmentPicker(this);
        diagnostics=DiagnosticLog.shared(this,vault.preferences.getBoolean("diagnostics",false));
        WebView.setWebContentsDebuggingEnabled((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0);
        Transport.prune(this);
        root=new FrameLayout(this);
        root.setBackgroundColor(Color.WHITE);
        launch=new LaunchOverlay(this,this::reloadPage);
        root.addView(launch,new FrameLayout.LayoutParams(-1,-1));
        setContentView(root);
        launch.language(vault.preferences.getString("displayLocale","auto"));
        launch.show(false);
        if(Build.VERSION.SDK_INT>=30){
            getWindow().setDecorFitsSystemWindows(false);
            getWindow().setStatusBarColor(Color.TRANSPARENT);getWindow().setNavigationBarColor(Color.TRANSPARENT);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets a=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout());
                android.graphics.Insets k=insets.getInsets(WindowInsets.Type.ime());
                root.setPadding(a.left,a.top,a.right,Math.max(a.bottom,k.bottom));return insets;
            });
        }
        appearance(vault.preferences.getString("appearance","system"));
        makeWeb();
    }
    private void settings(WebView view){
        WebSettings x=view.getSettings();
        x.setJavaScriptEnabled(true);x.setAllowFileAccess(false);x.setAllowContentAccess(false);
        x.setAllowFileAccessFromFileURLs(false);x.setAllowUniversalAccessFromFileURLs(false);
        x.setJavaScriptCanOpenWindowsAutomatically(false);x.setSupportMultipleWindows(false);
        x.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    }
    private void makeWeb(){
        webPainted=false;pageCommitted=false;pageFailed=false;
        web=new WebView(this){
            @Override protected void onSizeChanged(int w,int h,int oldw,int oldh){
                super.onSizeChanged(w,h,oldw,oldh);
                if(floatingId!=null)floatingModal=true;
            }
            @Override public boolean dispatchTouchEvent(MotionEvent event){
                if(event.getActionMasked()==MotionEvent.ACTION_DOWN&&routedToPreview(event))return false;
                return super.dispatchTouchEvent(event);
            }
        };settings(web);
        // Lock only the app shell; preview WebViews keep their own gestures.
        web.getSettings().setBuiltInZoomControls(false);
        web.getSettings().setSupportZoom(false);
        web.setBackgroundColor(backgroundColor(vault.preferences.getString("appearance","system")));
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)){
            WebViewCompat.addWebMessageListener(web,"AndroidSeekDeck",Collections.singleton(ORIGIN),(view,message,origin,main,reply)->{
                if(view!=web||!main||!ORIGIN.equals(origin.toString().replaceFirst("/$","")))return;
                String data=message.getData();if(data==null||data.length()>38_000_000)return;
                port=reply;
                try{
                    JSONObject packet=new JSONObject(data);
                    dispatch(packet.getLong("id"),packet.getJSONObject("value"),reply);
                }catch(Exception ignored){}
            });
        }else Toast.makeText(this,"请更新 Android System WebView 后重试。",Toast.LENGTH_LONG).show();
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setMediaPlaybackRequiresUserGesture(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                Uri u=r.getUrl();
                if(!"https".equals(u.getScheme())||!HOST.equals(u.getHost())||u.getPort()!=-1||u.getUserInfo()!=null||!"GET".equals(r.getMethod()))return denied();
                String path=u.getPath();
                if(path==null||!path.matches("/[a-zA-Z0-9_./~-]{1,300}")||path.contains("..")||path.contains("//"))return denied();
                try{
                    String ext=path.substring(path.lastIndexOf('.')+1);
                    String mime;
                    switch(ext){case "html":mime="text/html";break;case "js":mime="application/javascript";break;case "css":mime="text/css";break;
                    case "svg":mime="image/svg+xml";break;case "woff2":mime="font/woff2";break;
                    default:mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);}
                    InputStream asset=getAssets().open(path.substring(1));
                    if(path.equals("/android-bridge.js")){
                        int width=getResources().getConfiguration().smallestScreenWidthDp;
                        byte[] prefix=("window.seekDeckAndroidSmallestWidth="+width+";\n").getBytes(StandardCharsets.UTF_8);
                        asset=new SequenceInputStream(new ByteArrayInputStream(prefix),asset);
                    }
                    return new WebResourceResponse(mime==null?"application/octet-stream":mime,mime!=null&&(mime.startsWith("text/")||ext.equals("js"))?"UTF-8":null,asset);
                }catch(Exception e){return denied();}
            }
            @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){
                if(!r.isForMainFrame())return true;
                Uri u=r.getUrl();
                if(PAGE.equals(u.toString()))return false;
                if(r.hasGesture()&&"https".equals(u.getScheme())&&!HOST.equals(u.getHost()))open(u);
                return true;
            }
            @Override public void onPageCommitVisible(WebView v,String url){pageCommitted(v,url);}
            @Override public void onPageFinished(WebView v,String url){pageCommitted(v,url);}
            private void pageCommitted(WebView v,String url){
                if(v==web&&PAGE.equals(url)&&!pageFailed)pageCommitted=true;
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError error){
                if(v==web&&request.isForMainFrame())paintFailure();
            }
            @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                if(v!=web)return false;
                attachmentPicker.reset();
                diagnostics.add("web","processTerminated","");
                removePreview();port=null;
                ++paintTicket;
                root.removeView(v);v.destroy();returning=true;launch.show(true);
                makeWeb();if(resumed)awaitPaint(false);
                return true;
            }
        });
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView v,ValueCallback<Uri[]> cb,FileChooserParams p){
                if(attachmentPicker.busy()){cb.onReceiveValue(null);return true;}
                if(files!=null)files.onReceiveValue(null);
                files=cb;
                Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType("*/*").addCategory(Intent.CATEGORY_OPENABLE);
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,p.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
                ArrayList<String> accept=new ArrayList<>();
                for(String row:p.getAcceptTypes())for(String type:row.split(",")){
                    String x=type.trim();
                    if(x.startsWith("."))x=MimeTypeMap.getSingleton().getMimeTypeFromExtension(x.substring(1).toLowerCase(Locale.ROOT));
                    if(x!=null&&x.contains("/")&&!x.equals("*/*"))accept.add(x);
                }
                if(!accept.isEmpty())i.putExtra(Intent.EXTRA_MIME_TYPES,accept.toArray(new String[0]));
                try{startActivityForResult(i,12);return true;}catch(Exception e){files=null;return false;}
            }
            @Override public void onPermissionRequest(PermissionRequest req){
                runOnUiThread(()->{
                    if(!ORIGIN.equals(req.getOrigin().toString().replaceFirst("/$",""))||
                        !Arrays.equals(req.getResources(),new String[]{PermissionRequest.RESOURCE_AUDIO_CAPTURE})||!resumed){req.deny();return;}
                    if(checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED)req.grant(req.getResources());
                    else{if(mic!=null)mic.deny();mic=req;requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO},14);}
                });
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest req){runOnUiThread(()->{if(mic==req)mic=null;});}
        });
        root.addView(web,0,new FrameLayout.LayoutParams(-1,-1));
        web.loadUrl(PAGE);
    }
    private static WebResourceResponse denied(){return new WebResourceResponse("text/plain","UTF-8",403,"Forbidden",Collections.emptyMap(),new ByteArrayInputStream(new byte[0]));}
    @Override protected void onResume(){
        super.onResume();resumed=true;diagnostics.add("app","completed","appForeground");
        if(!pageFailed&&(needsResumeProbe||!webPainted))awaitPaint(needsResumeProbe&&webPainted);
        needsResumeProbe=false;
    }
    @Override protected void onStop(){
        needsResumeProbe=true;returning=true;++paintTicket;
        super.onStop();
    }
    private void reloadPage(){
        if(isFinishing()||isDestroyed()||web==null)return;
        attachmentPicker.reset();
        ++paintTicket;webPainted=false;pageCommitted=false;pageFailed=false;port=null;removePreview();
        launch.show(returning);
        web.reload();
        // onPageFinished is not a paint signal; the probe below also covers a stalled load.
        if(resumed)awaitPaint(false);
    }
    private void awaitPaint(boolean deferOverlay){
        final WebView view=web;
        final long ticket=++paintTicket;
        final long deadline=SystemClock.uptimeMillis()+LaunchSequence.FAILURE_MS;
        if(deferOverlay)handler.postDelayed(()->{
            if(paintCurrent(view,ticket)&&launch.getVisibility()!=View.VISIBLE){launch.show(true);}
        },LaunchSequence.RETURN_GRACE_MS);
        handler.postAtTime(()->{
            if(!paintCurrent(view,ticket))return;
            paintFailure();
        },deadline);
        probePaint(view,ticket);
    }
    private void paintFailure(){
        ++paintTicket;webPainted=false;pageFailed=true;
        diagnostics.add("web","failed","");
        launch.failure();
    }
    private boolean paintCurrent(WebView view,long ticket){
        return view==web&&ticket==paintTicket&&!isFinishing()&&!isDestroyed();
    }
    private void probePaint(WebView view,long ticket){
        if(!paintCurrent(view,ticket))return;
        if(!pageCommitted){handler.postDelayed(()->probePaint(view,ticket),60);return;}
        view.evaluateJavascript(UI_READY,ready->{
            if(!paintCurrent(view,ticket))return;
            if(!"true".equals(ready)){
                handler.postDelayed(()->probePaint(view,ticket),60);
                return;
            }
            view.postVisualStateCallback(ticket,new WebView.VisualStateCallback(){
                @Override public void onComplete(long id){
                    if(!paintCurrent(view,id))return;
                    ++paintTicket;webPainted=true;
                    launch.dismiss();
                    view.invalidate();
                }
            });
        });
    }
    @Override protected void onPause(){resumed=false;cancelPublicReader(null);diagnostics.add("app","completed","appBackground");super.onPause();}
    @Override protected void onDestroy(){discardHistoryZip();gifTarget=null;gifBytes=null;attachmentPicker.close();++paintTicket;launch.dismiss();if(isFinishing()){Transport.turns.clear();Transport.stopWhenIdle(this);}port=null;removePreview();if(web!=null){root.removeView(web);web.destroy();}super.onDestroy();}
    @Override public void onConfigurationChanged(Configuration c){super.onConfigurationChanged(c);appearance(vault.preferences.getString("appearance","system"));launch.language(vault.preferences.getString("displayLocale","auto"));}
    @Override public void onBackPressed(){
        if(launch.getVisibility()==View.VISIBLE){
            if(Transport.wholeTurn()||!Transport.active.isEmpty())moveTaskToBack(true);
            else super.onBackPressed();
            return;
        }
        web.evaluateJavascript("window.seekDeckAndroidBack?.() === true",handled->{
            if("true".equals(handled)||isFinishing()||isDestroyed())return;
            // The trusted chat surface owns full screen → preview → chat.
            if(preview!=null&&previewSurface.isShown()){parkPreview();return;}
            if(Transport.wholeTurn()||!Transport.active.isEmpty())moveTaskToBack(true);
            else super.onBackPressed();
        });
    }
    private static final int SAVE_GIF_DOCUMENT=72, SAVE_HISTORY_ZIP_DOCUMENT=73;
    private static final int HISTORY_ZIP_CHUNK=256*1024;
    private static final long HISTORY_ZIP_LIMIT=512L*1024*1024;
    private File historyZipFile;
    private String historyZipName,historyZipHandle;
    private long historyZipSize,historyZipWritten;
    private Reply historyZipPicker;
    private void discardHistoryZip(){
        if(historyZipFile!=null)historyZipFile.delete();
        historyZipFile=null;historyZipHandle=null;historyZipName=null;
        historyZipSize=0;historyZipWritten=0;historyZipPicker=null;
    }
    private void handleHistoryZip(String op,JSONObject q,Reply r)throws Exception{
        if(op.equals("historyZipStage")){
            long size=q.optLong("size",-1);
            String name=q.optString("name");
            if(!resumed||historyZipFile!=null||size<22||size>HISTORY_ZIP_LIMIT||
                !name.matches("deepseek_data-[0-9]{4}-[0-9]{2}-[0-9]{2}(-chat|-selected)?[.]zip")){
                r.ok(false);return;
            }
            File dir=new File(getCacheDir(),"history-export");
            if(!dir.isDirectory()&&!dir.mkdirs()){r.ok(false);return;}
            File[] old=dir.listFiles();
            if(old!=null)for(File item:old)
                if(item.getName().endsWith(".part")&&item.lastModified()<System.currentTimeMillis()-3600000L)item.delete();
            historyZipFile=File.createTempFile("zip-",".part",dir);
            historyZipName=name;historyZipHandle=UUID.randomUUID().toString();
            historyZipSize=size;historyZipWritten=0;r.ok(historyZipHandle);return;
        }
        if(historyZipFile==null||!historyZipHandle.equals(q.optString("handle"))||historyZipPicker!=null){r.ok(false);return;}
        if(op.equals("historyZipCancel")){discardHistoryZip();r.ok(true);return;}
        if(op.equals("historyZipAppend")){
            String encoded=q.optString("data");
            if(!resumed||q.optLong("offset",-1)!=historyZipWritten||encoded.isEmpty()||
                encoded.length()>((HISTORY_ZIP_CHUNK+2)/3)*4){r.ok(false);return;}
            byte[] bytes=android.util.Base64.decode(encoded,android.util.Base64.NO_WRAP);
            if(bytes.length!=Math.min(HISTORY_ZIP_CHUNK,historyZipSize-historyZipWritten)||bytes.length==0){r.ok(false);return;}
            if(historyZipWritten==0&&(bytes.length<4||bytes[0]!=0x50||bytes[1]!=0x4b||bytes[2]!=0x03||bytes[3]!=0x04)){
                r.ok(false);return;
            }
            try(OutputStream output=new FileOutputStream(historyZipFile,true)){output.write(bytes);}
            catch(IOException e){discardHistoryZip();throw e;}
            historyZipWritten+=bytes.length;r.ok(true);return;
        }
        if(!resumed||historyZipWritten!=historyZipSize||historyZipFile.length()!=historyZipSize){r.ok(false);return;}
        historyZipPicker=r;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("application/zip").putExtra(Intent.EXTRA_TITLE,historyZipName),SAVE_HISTORY_ZIP_DOCUMENT);
        } catch(Exception e){discardHistoryZip();r.ok(false);}
    }
    private Reply gifTarget;
    private byte[] gifBytes;
    @Override protected void onActivityResult(int req,int result,Intent i){
        super.onActivityResult(req,result,i);
        if(req==SAVE_HISTORY_ZIP_DOCUMENT){
            if(historyZipPicker==null)return;
            Reply pending=historyZipPicker;File source=historyZipFile;
            historyZipFile=null;discardHistoryZip();
            Uri destination=i==null?null:i.getData();
            if(result!=RESULT_OK||destination==null||!"content".equals(destination.getScheme())){
                source.delete();pending.ok(result==RESULT_CANCELED?"cancelled":false);return;
            }
            execute(pending,()->{
                try(InputStream input=new FileInputStream(source);
                    OutputStream output=getContentResolver().openOutputStream(destination,"wt")){
                    if(output==null)return false;
                    byte[] buffer=new byte[32768];
                    for(int n;(n=input.read(buffer))!=-1;)output.write(buffer,0,n);
                    return true;
                } finally {source.delete();}
            },"history-zip-save");
            return;
        }
        if(req==SAVE_GIF_DOCUMENT&&gifTarget!=null){
            Reply pending=gifTarget; byte[] bytes=gifBytes; gifTarget=null;gifBytes=null;
            if(result!=RESULT_OK){pending.ok("cancelled");return;}
            Uri destination=i==null?null:i.getData();
            if(destination==null||!"content".equals(destination.getScheme())){pending.ok(false);return;}
            execute(pending,()->{
                try(OutputStream output=getContentResolver().openOutputStream(destination,"wt")){
                    if(output==null)return false;
                    output.write(bytes);return true;
                }
            },"image-export");
            return;
        }
        if(AttachmentPicker.owns(req)){attachmentPicker.result(req,result,i);return;}
        if(req==12&&files!=null){ValueCallback<Uri[]> f=files;files=null;
            if(result!=RESULT_OK||i==null){f.onReceiveValue(null);return;}
            ArrayList<Uri> out=new ArrayList<>();ClipData clip=i.getClipData();
            if(clip!=null)for(int k=0;k<clip.getItemCount();k++){Uri u=clip.getItemAt(k).getUri();if(u!=null&&"content".equals(u.getScheme()))out.add(u);}
            else if(i.getData()!=null&&"content".equals(i.getData().getScheme()))out.add(i.getData());
            f.onReceiveValue(out.toArray(new Uri[0]));
        }
        if(req==16&&pendingInstall!=null&&getPackageManager().canRequestPackageInstalls()){
            File f=pendingInstall;pendingInstall=null;install(f);
        }
    }
    @Override public void onRequestPermissionsResult(int req,String[] permissions,int[] results){
        super.onRequestPermissionsResult(req,permissions,results);
        if(req==14&&mic!=null){PermissionRequest p=mic;mic=null;
            if(results.length>0&&results[0]==PackageManager.PERMISSION_GRANTED)p.grant(p.getResources());else p.deny();}
        if(req==15&&locationReply!=null){Reply r=locationReply;locationReply=null;location(r);}
    }
    void startGeneration(){
        if(resumed)startForegroundService(new Intent(this,GenerationService.class));
    }
    void notifyPermission(){
        if(resumed&&Build.VERSION.SDK_INT>=33&&checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)!=PackageManager.PERMISSION_GRANTED&&
           !vault.preferences.getBoolean("notified",false)){
            vault.preferences.edit().putBoolean("notified",true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS},13);
        }
    }
    void event(JSONObject e){handler.post(()->{if(port!=null)send(port,o("event",e));});}
    void send(JavaScriptReplyProxy target,JSONObject packet){if(port!=null)try{target.postMessage(packet.toString());}catch(Exception ignored){}}
    final class Reply {
        final long id, started=SystemClock.elapsedRealtime();
        final JavaScriptReplyProxy target;
        final String operation;
        final int trace=diagnostics.ticket();
        Reply(long i,JavaScriptReplyProxy t,String op){id=i;target=t;operation=DiagnosticLog.BRIDGE_OPS.contains(op)?op:"";}
        void log(String phase){
            if(!operation.isEmpty())diagnostics.addIfCurrent(trace,"feature",phase,operation,"",0,SystemClock.elapsedRealtime()-started);
        }
        void ok(Object value){
            log(Boolean.FALSE.equals(value)||(value instanceof JSONObject&&(((JSONObject)value).has("error")||"error".equals(((JSONObject)value).optString("state"))))?"failed":"completed");
            handler.post(()->send(target,o("id",id,"value",value==null?NIL:value)));
        }
        void billing(JSONObject value,long revision){
            handler.post(()->{
                synchronized(vault){
                    JSONObject checked = revision==vault.magpieRevision() ? value :
                        MagpieBilling.unavailable("unavailable",new JSONArray());
                    log("available".equals(checked.optString("status"))?"completed":"failed");
                    send(target,o("id",id,"value",checked));
                }
            });
        }
        void fail(String error){log("failed");handler.post(()->send(target,o("id",id,"error",error)));}
    }
    interface Operation {Object run()throws Exception;}
    void execute(Reply r,Operation action,String fallback){
        Transport.pool.execute(()->{try{r.ok(action.run());}catch(Exception e){
            String m=e.getMessage();r.fail(m!=null&&m.matches("(update|connection|image|magpie|mineru|vision|http|model)-[a-z0-9-]{1,64}")?m:fallback);
        }});
    }
    private void dispatch(long id,JSONObject q,JavaScriptReplyProxy target){
        String op=q.optString("op");
        Reply r=new Reply(id,target,op);
        try{
            switch(op){
                case "historyZipStage":case "historyZipAppend":case "historyZipSave":case "historyZipCancel":handleHistoryZip(op,q,r);break;
                case "pickAttachment":attachmentPicker.pick(q,r);break;
                case "readAttachmentChunk":attachmentPicker.read(q,r);break;
                case "releaseAttachment":attachmentPicker.release(q,r);break;
                case "cancelAttachment":attachmentPicker.cancel(q,r);break;
                case "status":r.ok(vault.status());break;
                case "keyDeviceLabel":r.ok(Build.MODEL);break;
                case "displayLocale":
                    String locale=q.optString("preference");
                    if(locale.matches("auto|zh-CN|zh-TW|en-US")){
                        if(!locale.equals(vault.preferences.getString("displayLocale","auto")))
                            vault.preferences.edit().putString("displayLocale",locale).apply();
                        launch.language(locale);
                    }
                    r.ok(true);break;
                case "appearance":appearance(q.optString("preference"));r.ok(true);break;
                case "modelConnections":r.ok(o("connections",vault.connections(),"legacy",o("connectionId","deepseek","modelId","deepseek-flash")));break;
                case "chatSyncConfig":case "chatSyncConnect":case "chatSyncGet":case "chatSyncPut":
                case "chatSyncJournalList":case "chatSyncJournalTag":case "chatSyncObjectName":case "chatSyncReveal":
                    if(op.equals("chatSyncReveal")&&!resumed){r.fail("secret-unavailable");break;}
                    Transport.pool.execute(()->{try{r.ok(chatDav.run(op,q));}catch(Exception e){
                        if((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE)!=0){
                            StringBuilder details=new StringBuilder(e.getClass().getSimpleName());
                            for(StackTraceElement point:e.getStackTrace()){
                                if(point.getClassName().startsWith("top.sushuheng.seekdeck."))details.append(' ').append(point.getMethodName()).append(':').append(point.getLineNumber());
                            }
                            android.util.Log.w("SeekDeckDavQA",details.toString());
                        }
                        r.fail(ChatDav.failure(e));
                    }});break;
                case "settingsRevealSecret": {
                    if(!resumed){r.fail("secret-unavailable");break;}
                    String field=q.optString("field"), key="";
                    if(field.equals("official"))key="deepseek";
                    else if(field.equals("mineru"))key="mineru";
                    else if(field.equals("connection")){key=q.optString("connectionId");vault.config(key);}
                    r.ok(key.isEmpty()?"":vault.secret(key));break;
                }
                case "providerConfig":r.ok(provider());break;
                case "providerKeyStatus":r.ok(o("hasKey",!vault.secret("deepseek").isEmpty()));break;
                case "providerSave":vault.secret("deepseek",q.optString("secret").trim());event(o("type","status","status",vault.status()));r.ok(provider());break;
                case "modelConnectionSave":Object c=vault.save(q);event(o("type","status","status",vault.status()));r.ok(c);break;
                case "modelConnectionCatalog":case "modelConnectionProbe":execute(r,()->Features.catalog(vault,q,op.endsWith("Probe")),"connection-unavailable");break;
                case "magpieJoinBrowser":open(Uri.parse(Transport.origin(q.getString("base"))+"/join"));r.ok(true);break;
                case "magpieJoin":execute(r,()->Features.join(this,q),"magpie-join-unavailable");break;
                case "magpieImageModels":execute(r,()->Features.imageModels(vault),"image-catalog");break;
                case "magpieImageRun":startGeneration();execute(r,()->{try{return Features.imageRun(vault,q);}finally{Transport.stopWhenIdle(this);}},"image-outcome-uncertain");break;
                case "providerBudget":execute(r,()->Budgets.read(vault,q),"connection-unavailable");break;
                case "magpieBillingRead":
                    final long billingRevision=vault.magpieRevision();
                    Transport.pool.execute(()->r.billing(MagpieBilling.read(vault,q,billingRevision),billingRevision));
                    break;
                case "publicPricing":execute(r,()->Features.pricing(q.optString("source")),"pricing-unavailable");break;
                case "androidTurnStart":String start=q.getString("taskId");if(!Transport.valid(start)||Transport.turns.size()>=8){r.fail("request-invalid");break;}startGeneration();Transport.turns.add(start);notifyPermission();r.ok(true);break;
                case "androidTurnEnd":Transport.turns.remove(q.optString("taskId"));Transport.stopWhenIdle(this);r.ok(true);break;
                case "request":Transport.request(this,q);r.ok(true);break;
                case "cancel":Transport.cancel(q.optString("id"));r.ok(true);break;
                case "chatContinuityPoll":
                    Transport.replayReads.execute(()->{
                        try{r.ok(Transport.poll(this,q.optString("id"),q.optInt("cursor")));}
                        catch(Exception error){r.fail("background-chat-unavailable");}
                    });break;
                case "chatContinuityAck":String stream=q.optString("id");if(Transport.valid(stream)&&!Transport.active.contains(stream))Transport.journal(this,stream).delete();r.ok(true);break;
                case "location":if(q.optBoolean("requestPermission")&&checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)!=PackageManager.PERMISSION_GRANTED&&resumed){
                        locationReply=r;requestPermissions(new String[]{Manifest.permission.ACCESS_COARSE_LOCATION},15);
                    }else location(r);break;
                case "codePreviewDigest":{
                    String html=q.optString("html");
                    if(html.isEmpty()||html.length()>1048576){r.ok(false);break;}
                    byte[] digest=java.security.MessageDigest.getInstance("SHA-256").digest(html.getBytes(StandardCharsets.UTF_8));
                    StringBuilder hex=new StringBuilder();
                    for(byte b:digest)hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
                    r.ok(hex.toString());break;
                }
                case "codePreviewPinnedLibrary":{
                    if(!resumed){r.ok(false);break;}
                    final String library=q.optString("id");
                    final String source=q.optString("source");
                    execute(r,()->pinnedPreviewLibrary(library,source),"preview-cdn-unavailable");break;
                }
                case "codePreviewShow":case "codePreviewMove":r.ok(placePreview(q,op.endsWith("Show")));break;
                case "codePreviewReset":
                    if(q.has("id"))discardPreview(q.optString("id"));else removePreview();
                    r.ok(true);break;
                case "codePreviewHide":
                    if(previewId!=null&&previewId.equals(q.optString("id",previewId)))parkPreview();
                    r.ok(true);break;
                case "browserObserve":case "browserAction":case "browserReceipt":case "browserReady":previewCommand(q,r,op);break;
                case "browserCancelPublic":
                    if(q.optString("ticket").matches("[0-9a-f]{24}"))cancelPublicReader(q.optString("ticket"));
                    r.ok(true);break;
                case "browserReadPublic":readPublic(q,r);break;
                case "codeArtifactShare":case "codeArtifactCopyImage":case "saveGeneratedImage":case "exportGeneratedImage":handleArtifact(op,q,r);break;
                case "shareGeneratedPrompt":Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT,q.getString("text"));startActivity(Intent.createChooser(share,null));r.ok(true);break;
                case "appUpdateLocalStatus":r.ok(Updates.current(this));break;
                case "appUpdateCheck":execute(r,()->Updates.check(this),"update-catalog");break;
                case "appUpdateDownload":
                    if(!resumed||downloadBusy||Transport.wholeTurn()||!Transport.active.isEmpty()){r.fail("update-active-work");break;}
                    downloadBusy=true;
                    Transport.pool.execute(()->{try{
                        File f=Updates.download(this,q);
                        handler.post(()->{downloadBusy=false;if(!resumed||Transport.wholeTurn()||!Transport.active.isEmpty()){r.fail("update-active-work");return;}try{install(f);r.ok(Updates.current(this));}catch(Exception e){r.fail("update-share");}});
                    }catch(Exception e){handler.post(()->downloadBusy=false);r.fail("update-integrity".equals(e.getMessage())?"update-integrity":"update-download");}});break;
                case "stageMinerUDocument":r.ok(documents.stage(this,q));break;
                case "appendMinerUDocument":r.ok(documents.append(q));break;
                case "cancelMinerUDocument":documents.cancel(q.optString("id"));r.ok(true);break;
                case "parseMinerUDocument":execute(r,()->documents.run(this,q),"mineru-unavailable");break;
                case "mineruTokenStatus":r.ok(o("hasToken",!vault.secret("mineru").isEmpty()));break;
                case "mineruSaveToken":vault.secret("mineru",q.optString("token").trim());r.ok(true);break;
                case "prepareVisionFile":execute(r,()->Features.vision(this,q),"vision-unavailable");break;
                case "cancelVisionFile":r.ok(true);break;
                case "diagnosticStatus":r.ok(diagnostics.snapshot(q.optLong("knownRevision",-1)));break;
                case "diagnosticSetEnabled":r.ok(diagnostics.setEnabled(q.getBoolean("enabled")));break;
                case "diagnosticClear":r.ok(diagnostics.clear());break;
                case "diagnosticExport":r.ok(exportDiagnostics());break;
                case "diagnosticFeature":diagnostics.feature(q.optString("feature"),q.optString("phase"));r.ok(true);break;
                case "diagnosticStream":diagnostics.recovery(q.optString("kind"));r.ok(true);break;
                case "diagnosticScriptFault":diagnostics.script(q.optString("kind"));r.ok(true);break;
                default:r.fail("功能尚未接入安卓测试版。");
            }
        }catch(Exception e){
            if(op.equals("request"))diagnostics.add("network","rejectedRequest","");
            String message=e.getMessage();r.fail(message!=null&&message.matches("(request|connection|image|magpie)-[a-z0-9-]{1,50}")?message:"操作未完成。");
        }
    }
    private JSONObject provider()throws Exception{return o("mode","official","format","messages","officialModel","deepseek-flash","customModel","","base",Vault.OFFICIAL,"hasKey",!vault.secret("deepseek").isEmpty());}
    private boolean darkMode(String preference){
        return preference.equals("dark")||(preference.equals("system")&&(getResources().getConfiguration().uiMode&Configuration.UI_MODE_NIGHT_MASK)==Configuration.UI_MODE_NIGHT_YES);
    }
    private int backgroundColor(String preference){return darkMode(preference)?Color.rgb(20,20,22):Color.WHITE;}
    private void appearance(String preference){
        if(!preference.matches("system|light|dark"))return;
        vault.preferences.edit().putString("appearance",preference).apply();
        boolean dark=darkMode(preference);
        root.setBackgroundColor(backgroundColor(preference));
        launch.colors(dark);
        if(web!=null)web.setBackgroundColor(floatingId==null?backgroundColor(preference):Color.TRANSPARENT);
        tintGrip(preference);
        if(Build.VERSION.SDK_INT>=30){
            WindowInsetsController i=getWindow().getInsetsController();
            if(i!=null){int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;i.setSystemBarsAppearance(dark?0:mask,mask);}
        }else{
            getWindow().setStatusBarColor(dark?Color.BLACK:Color.WHITE);getWindow().setNavigationBarColor(dark?Color.BLACK:Color.WHITE);
            getWindow().getDecorView().setSystemUiVisibility(dark?0:View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
        }
    }
    private Reply locationReply;
    private void location(Reply r){
        if(checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION)!=PackageManager.PERMISSION_GRANTED){
            r.ok(o("status","denied"));return;
        }
        try{
            LocationManager manager=getSystemService(LocationManager.class);
            Location last=manager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            if(last!=null && System.currentTimeMillis()-last.getTime()<600000){geocode(r,last);return;}
            if(Build.VERSION.SDK_INT>=30&&manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)){
                android.os.CancellationSignal c=new android.os.CancellationSignal();
                java.util.concurrent.atomic.AtomicBoolean complete=new java.util.concurrent.atomic.AtomicBoolean();
                handler.postDelayed(()->{if(complete.compareAndSet(false,true)){c.cancel();r.ok(o("status","unavailable"));}},6000);
                manager.getCurrentLocation(LocationManager.NETWORK_PROVIDER,c,getMainExecutor(),point->{
                    if(complete.compareAndSet(false,true)){if(point==null)r.ok(o("status","unavailable"));else geocode(r,point);}
                });
                return;
            }
        }catch(Exception ignored){}
        r.ok(o("status","unavailable"));
    }
    private void geocode(Reply r,Location point){
        execute(r,()->{
            if(!Geocoder.isPresent())return o("status","unavailable");
            java.util.List<Address> list=new Geocoder(this,Locale.SIMPLIFIED_CHINESE).getFromLocation(point.getLatitude(),point.getLongitude(),1);
            if(list==null||list.isEmpty())return o("status","unavailable");
            Address a=list.get(0);
            return o("status","located","region",a.getCountryCode(),"province",a.getAdminArea(),"city",a.getLocality());
        },"location-unavailable");
    }
    private void open(Uri uri){try{startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(ActivityNotFoundException ignored){}}
    private final class Observation extends View {
        final String ticket;
        final int[] glowAlpha={252,214,161,112,74,41,23,13};
        final android.graphics.Paint glowPaint=new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
        android.graphics.Shader glowShader;
        float glowWidth,glowHeight;
        Observation(String ticket,boolean reduceMotion) {
            super(MainActivity.this);this.ticket=ticket;
            glowPaint.setStyle(android.graphics.Paint.Style.STROKE);
            setClickable(true);setFocusable(true);setContentDescription("Agent");
            if(!reduceMotion&&android.animation.ValueAnimator.areAnimatorsEnabled()){
                android.view.animation.AlphaAnimation pulse=new android.view.animation.AlphaAnimation(.73f,1f);
                pulse.setDuration(1750);pulse.setRepeatMode(android.view.animation.Animation.REVERSE);
                pulse.setRepeatCount(android.view.animation.Animation.INFINITE);startAnimation(pulse);
            }
        }
        @Override protected void onDraw(android.graphics.Canvas canvas) {
            float d=getResources().getDisplayMetrics().density,w=getWidth(),h=getHeight();
            if(w<=0||h<=0)return;
            if(glowShader==null||glowWidth!=w||glowHeight!=h){
                glowWidth=w;glowHeight=h;
                glowShader=new android.graphics.LinearGradient(0,h*.15f,w,h*.45f,
                    new int[]{0xff7aebff,0xff79a4ff,0xffde78ff,0xffff7adb},
                    new float[]{0f,.28f,.72f,1f},android.graphics.Shader.TileMode.CLAMP);
            }
            glowPaint.setShader(glowShader);
            glowPaint.setStrokeWidth(1.5f*d);
            float radius=Math.min(32*d,Math.min(w,h)/5);
            for(int i=glowAlpha.length-1;i>=0;i--){
                float inset=(i+.75f)*d;
                if(w<=2*inset||h<=2*inset)continue;
                glowPaint.setAlpha(glowAlpha[i]);
                float r=Math.max(0,radius-inset);
                canvas.drawRoundRect(inset,inset,w-inset,h-inset,r,r,glowPaint);
            }
        }
    }
    private void previewCommand(JSONObject q,Reply r,String op){
        String ticket=q.optString("ticket");
        String target=q.optString("id");
        Tab tab=target.equals(previewId)?new Tab():parked.get(target);
        if(tab==null||tab.token==null||!tab.token.equals(q.optString("token"))||!ticket.matches("[0-9a-f]{24}")){r.ok(false);return;}
        Observation lock=(Observation)tab.surface.getTag();
        if("browserObserve".equals(op)){
            if(q.optBoolean("active")){
                if(!resumed||lock!=null){r.ok(false);return;}
                lock=new Observation(ticket,q.optBoolean("reduceMotion"));
                tab.view.clearFocus();tab.view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
                tab.view.setEnabled(false);
                tab.surface.setTag(lock);tab.surface.addView(lock,new FrameLayout.LayoutParams(-1,-1));
                if(tab.grip!=null)tab.grip.bringToFront();
            }else{
                if(lock==null||!ticket.equals(lock.ticket)){r.ok(false);return;}
                lock.clearAnimation();tab.surface.removeView(lock);tab.surface.setTag(null);
                tab.view.setEnabled(true);tab.view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
            }
            r.ok(true);return;
        }
        if(!resumed||lock==null||!ticket.equals(lock.ticket)){r.ok(false);return;}
        String command="null";
        if("browserAction".equals(op)){
            JSONObject data=q.optJSONObject("command");
            if(data==null||data.toString().length()>4096){r.ok(false);return;}
            command="JSON.parse("+JSONObject.quote(data.toString())+")";
        }else if("browserReady".equals(op))command="{action:'ready'}";
        tab.view.evaluateJavascript("window.__shPreview?.("+command+","+JSONObject.quote(ticket)+")",value->{
            try{
                Object result=new JSONTokener(value).nextValue();
                if(result instanceof Boolean||result instanceof String&&((String)result).length()<=20000)r.ok(result);
                else r.ok(false);
            }catch(Exception e){r.ok(false);}
        });
    }
    private void parkPreview(){
        if(preview==null)return;
        clearFloating(previewId);
        if(previewToken==null){destroyPreview();return;}
        preview.clearFocus();
        previewSurface.setVisibility(View.INVISIBLE);
        parked.put(previewId,new Tab());
        preview=null;previewGrip=null;gripMaterial=null;previewSurface=null;previewId=null;previewSource=null;previewToken=null;
    }
    private void discardPreview(String id){
        if(id.equals(previewId))destroyPreview();
        Tab tab=parked.remove(id);if(tab!=null)tab.discard();
    }
    private void removePreview(){
        cancelPublicReader(null);
        for(Tab tab:parked.values())tab.discard();
        parked.clear();
        destroyPreview();
    }
    private void destroyPreview(){
        if(previewId!=null)clearFloating(previewId);
        previewToken=null;previewSource=null;
        if(previewSurface!=null){
            root.removeView(previewSurface);
            previewSurface.removeAllViews();
            previewSurface=null;
            previewGrip=null;
            gripMaterial=null;
        }
        if(preview!=null){preview.destroy();preview=null;previewId=null;}
    }
    private String previewLayout(){
        try(BufferedReader reader=new BufferedReader(new InputStreamReader(getAssets().open("preview-fit.txt"),StandardCharsets.UTF_8))){
            StringBuilder html=new StringBuilder();
            String line;
            while((line=reader.readLine())!=null)html.append(line).append('\n');
            return html.toString();
        }catch(IOException missing){return "";}
    }
    private void tintGrip(String preference){
        if(previewGrip==null||gripMaterial==null)return;
        boolean dark=darkMode(preference);
        gripMaterial.setColor(dark?0xe6363841:0xe6f1f3f7);
        previewGrip.setColorFilter(dark?Color.WHITE:0xff20232c);
    }
    // The renderer is an isolated WebView. Its trusted sibling is always on
    // top and anchored in native dp, even before the DOM grip has been measured.
    private void placeGrip(String label,float d){
        if(previewGrip==null){
            ImageButton button=new ImageButton(this);
            previewGrip=button;
            button.setImageResource(R.drawable.preview_chevron);
            button.setScaleType(ImageView.ScaleType.CENTER);
            button.setFocusable(true);
            int inset=Math.round(16*d);
            android.graphics.drawable.GradientDrawable surface=new android.graphics.drawable.GradientDrawable();
            float r=12*d;
            surface.setCornerRadii(new float[]{0,0,r,r,r,r,0,0});
            gripMaterial=surface;
            surface.setStroke(Math.max(1,Math.round(d*.75f)),0x99909098);
            tintGrip(vault.preferences.getString("appearance","system"));
            button.setBackground(new android.graphics.drawable.InsetDrawable(surface,0,0,inset,0));
            button.setPadding(0,0,inset,0);
            button.setOnClickListener(v->{
                if(v==previewGrip&&v.isShown())
                    web.evaluateJavascript("document.querySelector('#conversation-details [data-right-pane-grip]')?.click()",null);
            });
            button.setOnTouchListener(new View.OnTouchListener(){
                float startX,startY;
                boolean tracking;
                public boolean onTouch(View v,MotionEvent event){
                    switch(event.getActionMasked()){
                        case MotionEvent.ACTION_DOWN:
                            startX=event.getRawX();startY=event.getRawY();tracking=true;break;
                        case MotionEvent.ACTION_POINTER_DOWN:case MotionEvent.ACTION_CANCEL:
                            tracking=false;break;
                        case MotionEvent.ACTION_UP:
                            float x=(event.getRawX()-startX)/d,y=(event.getRawY()-startY)/d;
                            if(tracking&&(Math.hypot(x,y)<8||(x>48&&x>Math.abs(y)*1.55)))v.performClick();
                            tracking=false;break;
                    }
                    return true;
                }
            });
            // Root already applies display cutout and IME insets. Do not add
            // a second inset; align the grip with the actual visible child.
            int w=Math.round(40*d),h=Math.round(92*d);
            previewSurface.addView(button,new FrameLayout.LayoutParams(w,h,Gravity.LEFT|Gravity.CENTER_VERTICAL));
            if(Build.VERSION.SDK_INT>=29)
                button.setSystemGestureExclusionRects(Collections.singletonList(new android.graphics.Rect(0,0,w,h)));
        }
        previewGrip.setContentDescription(label);
        previewGrip.bringToFront();
    }
    // The caller can choose only an exact URL from the packaged metadata for this ID.
    private static boolean containsURL(JSONArray candidates,String source){
        if(candidates!=null)for(int i=0;i<candidates.length();i++)
            if(source.equals(candidates.optString(i)))return true;
        return false;
    }
    private Object pinnedPreviewLibrary(String id,String source){
        final String hash;
        try{
            JSONObject entry=new JSONObject(previewDependency("preview-cdn-catalog.json")).optJSONObject(id);
            if(entry==null||!(containsURL(entry.optJSONArray("origins"),source)||
               containsURL(entry.optJSONArray("mirrors"),source)))return false;
            URL url=new URL(source);
            if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||url.getPort()!=-1||
               url.getQuery()!=null||url.getRef()!=null)return false;
            hash=entry.getString("sha256");
        }catch(Exception ignored){return false;}
        HttpURLConnection conn=null;
        try{
            long expires=SystemClock.elapsedRealtime()+6000;
            conn=(HttpURLConnection)new URL(source).openConnection();
            conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
            conn.setConnectTimeout(4000);conn.setReadTimeout(4000);
            conn.setRequestProperty("Cache-Control","no-store");
            if(conn.getResponseCode()!=200||conn.getContentLengthLong()>700_000)return false;
            try(InputStream input=conn.getInputStream();ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
                byte[] piece=new byte[8192];
                for(int n;(n=input.read(piece))!=-1;){
                    if(buffer.size()+n>700_000 || SystemClock.elapsedRealtime()>expires)throw new IOException();
                    buffer.write(piece,0,n);
                }
                byte[] bytes=buffer.toByteArray();
                byte[] digest=java.security.MessageDigest.getInstance("SHA-256").digest(bytes);
                StringBuilder hex=new StringBuilder(64);
                for(byte b:digest)hex.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
                if(hash.contentEquals(hex))return new String(bytes,StandardCharsets.UTF_8);
            }
        }catch(Exception ignored){}finally{if(conn!=null)conn.disconnect();}
        return false;
    }
    private static final java.util.regex.Pattern THREE_158_TAG=java.util.regex.Pattern.compile(
        "<script\\s+src\\s*=\\s*([\"'])https://cdn\\.jsdelivr\\.net/npm/three@0\\.158\\.0/build/three\\.min\\.js\\1\\s*>\\s*</script\\s*>");
    private String offlineClassicScript(String html){
        java.util.regex.Matcher tag=THREE_158_TAG.matcher(html);
        if(!tag.find())return html;
        String local=previewDependency("preview-three-r158.txt");
        return local.isEmpty()?html:html.substring(0,tag.start())+local+html.substring(tag.end());
    }
    private String previewThreeBootstrap(String html){
        if(!html.contains("https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js") &&
           !html.contains("https://unpkg.com/three@0.160.0/build/three.module.js"))return "";
        return previewDependency("preview-three-r160.txt");
    }
    private String previewDependency(String assetName){
        try(InputStream asset=getAssets().open(assetName);
            ByteArrayOutputStream buffer=new ByteArrayOutputStream()){
            byte[] bytes=new byte[8192];
            for(int n;(n=asset.read(bytes))!=-1;)buffer.write(bytes,0,n);
            return new String(buffer.toByteArray(),StandardCharsets.UTF_8);
        }catch(IOException ignored){return "";}
    }
    private static final Set<String> PREVIEW_CDNS=new HashSet<>(Arrays.asList(
        "cdn.jsdelivr.net","unpkg.com","cdnjs.cloudflare.com","fonts.googleapis.com","fonts.gstatic.com"));
    private static final String NO_PREVIEW_DIRECT_NETWORK="<script>(()=>{for(const key of "+
        "['RTCPeerConnection','webkitRTCPeerConnection','RTCDataChannel','RTCIceTransport','RTCSctpTransport','RTCDtlsTransport',"+
        "'WebTransport','WebSocket','EventSource','Worker','SharedWorker'])Object.defineProperty(globalThis,key,{value:undefined,configurable:false,writable:false});})();</script>";
    private static Set<String> approvedPreviewCDNs(JSONArray values){
        Set<String> hosts=new TreeSet<>();
        if(values!=null)for(int i=0;i<Math.min(values.length(),10);i++){
            String host=values.optString(i);
            if(PREVIEW_CDNS.contains(host))hosts.add(host);
        }
        return hosts;
    }
    private boolean placePreview(JSONObject q,boolean show){
        if(!show||!q.optBoolean("background",false))return displayPreview(q,show);
        String id=q.optString("id");
        Tab existing=id.equals(previewId)?new Tab():parked.get(id);
        if(existing!=null&&q.optString("token").equals(existing.token))return true;
        Tab active=preview==null?null:new Tab();
        // Do not detach or hide another tab while preparing an Agent page.
        if(active!=null&&!active.id.equals(id)){
            preview=null;previewSurface=null;previewId=null;previewSource=null;previewToken=null;previewGrip=null;gripMaterial=null;
        }
        try {return displayPreview(q,true);}
        finally{
            parkPreview();
            if(active!=null&&!active.id.equals(id))active.use();
        }
    }
    private boolean displayPreview(JSONObject q,boolean show){
        String id=q.optString("id");if(!id.matches("[a-zA-Z0-9._-]{1,96}"))return false;
        float d=getResources().getDisplayMetrics().density;
        int w=(int)(q.optDouble("width",0)*d),h=(int)(q.optDouble("height",0)*d);
        int x=(int)(q.optDouble("x",0)*d),y=(int)(q.optDouble("y",0)*d);
        w=Math.min(w,web.getWidth()-x);h=Math.min(h,web.getHeight()-y);
        boolean matching=id.equals(previewId)&&(!q.optBoolean("floating",false)||Objects.equals(previewToken,q.optString("token")));
        if(!show&&!matching)return false;
        if(w<=0||h<=0||x<0||y<0){
            if(matching&&!q.optBoolean("background",false))parkPreview();
            return false;
        }
        if(show){
            String original=q.optString("html");if(original.isEmpty()||original.length()>750000)return false;
            String html=q.optString("renderHtml",original);if(html.isEmpty()||html.length()>2_500_000)return false;
            String token=q.optString("token");
            boolean controlled=token.matches("[0-9a-f]{24}");
            if(!id.equals(previewId))parkPreview();
            Tab previous=parked.remove(id);
            if(previous!=null)previous.use();
            if(controlled&&preview!=null&&html.equals(previewSource)){
                previewToken=token;
            }else{
            String bootstrap=previewThreeBootstrap(html);
            String localScripts=bootstrap.isEmpty()?"'unsafe-inline'":"'unsafe-inline' blob:";
            Set<String> hosts=controlled?Collections.emptySet():approvedPreviewCDNs(q.optJSONArray("networkHosts"));
            StringBuilder sites=new StringBuilder();
            for(String host:hosts)sites.append(" https://").append(host);
            String connections=hosts.isEmpty()?"'none'":sites.toString().trim();
            destroyPreview();preview=new WebView(this);settings(preview);
            if(controlled){previewToken=token;previewSource=html;}
            preview.getSettings().setBlockNetworkLoads(hosts.isEmpty());
            android.webkit.CookieManager.getInstance().setAcceptThirdPartyCookies(preview,false);
            preview.setWebViewClient(new WebViewClient(){
                @Override public boolean onRenderProcessGone(WebView v,RenderProcessGoneDetail detail){
                    final Tab dead=v==preview?new Tab():parked.get(id);
                    if(dead!=null&&dead.view==v&&id.equals(dead.id)){
                        discardPreview(id);
                        if(dead.token!=null)event(o("type","previewEvicted","id",id,"token",dead.token));
                    }
                    return true;
                }
                @Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest request){return true;}
                @Override public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest request){
                    Uri url=request.getUrl();
                    if("http".equals(url.getScheme())||"https".equals(url.getScheme())){
                        if("https".equals(url.getScheme()) && hosts.contains(url.getHost()) &&
                           (url.getPort()==-1||url.getPort()==443) && url.getUserInfo()==null &&
                           ("GET".equals(request.getMethod())||"HEAD".equals(request.getMethod())))return null;
                        return new WebResourceResponse("text/plain","UTF-8",new ByteArrayInputStream(new byte[0]));
                    }
                    return null;
                }
            });
            previewId=id;
            previewSurface=new FrameLayout(this);
            previewSurface.addView(preview,new FrameLayout.LayoutParams(-1,-1));
            root.addView(previewSurface);
            if(launch.getVisibility()==View.VISIBLE)launch.bringToFront();
            String controller=controlled?previewDependency("preview-controller.txt"):"";
            String content="<!doctype html><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; script-src "+localScripts+sites+"; style-src 'unsafe-inline'"+sites+"; img-src data: blob:"+sites+"; font-src data:"+sites+"; media-src data: blob:; connect-src "+connections+"; worker-src 'none'; form-action 'none'; base-uri 'none'\">"+NO_PREVIEW_DIRECT_NETWORK+controller+bootstrap+previewLayout()+offlineClassicScript(html);
            if(controlled){
                content="<!doctype html><meta name='viewport' content='width=device-width,initial-scale=1'>"+
                    "<meta http-equiv='x-dns-prefetch-control' content='off'>"+
                    "<meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none';frame-src about:;script-src "+localScripts+";style-src 'unsafe-inline';img-src data: blob:;font-src data:;media-src data: blob:;base-uri 'none';form-action 'none'\">"+
                    "<style>html,body,iframe{display:block;border:0;width:100%;height:100%;margin:0;overflow:hidden}</style>"+controller+
                    "<iframe sandbox=\"allow-scripts\" referrerpolicy=\"no-referrer\" srcdoc=\""+android.text.TextUtils.htmlEncode(content)+"\"></iframe>";
            }
            preview.loadDataWithBaseURL("https://preview.invalid/",content,"text/html","UTF-8",null);
            }
        }
        if(preview==null||!id.equals(previewId))return false;
        FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(w,h);lp.leftMargin=x;lp.topMargin=y;
        previewSurface.setLayoutParams(lp);
        boolean offscreen=q.optBoolean("background",false);
        if(!offscreen&&!applyFloating(q,id,d,x,y,w,h)){parkPreview();return false;}
        previewSurface.setVisibility(offscreen?View.INVISIBLE:View.VISIBLE);
        return true;
    }
    File pendingInstall;
    void install(File f){
        if(!getPackageManager().canRequestPackageInstalls()){
            pendingInstall=f;
            startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())),16);
        }else{
            Intent i=new Intent(Intent.ACTION_VIEW).setDataAndType(TransferFiles.uri(f),"application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(i);
        }
    }
    File transfer(String name)throws Exception{
        File dir=new File(getCacheDir(),"transfer");dir.mkdirs();
        File[] prior=dir.listFiles();if(prior!=null)for(File f:prior)if(f.lastModified()<System.currentTimeMillis()-86400000L)f.delete();
        return new File(dir,name);
    }
    private boolean exportDiagnostics()throws Exception{
        if(!resumed)return false;
        String log=diagnostics.exportText();if(log==null)return false;
        String stamp=java.time.Instant.now().toString().replace(':','-');
        File file=transfer("ShuHengChat-Android-"+stamp+".log");
        try(OutputStream out=new FileOutputStream(file)){out.write(log.getBytes(StandardCharsets.UTF_8));}
        Uri uri=TransferFiles.uri(file);
        Intent share=new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_STREAM,uri)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        share.setClipData(ClipData.newRawUri(file.getName(),uri));
        startActivity(Intent.createChooser(share,null));
        return true;
    }
    void handleArtifact(String op,JSONObject q,Reply r)throws Exception{
        if(!resumed){r.ok(false);return;}
        String data=q.optString("dataUrl",q.has("png")?"data:image/png;base64,"+q.optString("png"):""), content=q.optString("text",q.optString("content",q.optString("source")));
        byte[] bytes;String extension;
        if(!data.isEmpty()){Features.Picture image=Features.Picture.url(data);bytes=image.bytes;extension=image.ext;}
        else{
            extension=q.optString("name","artifact.txt").replaceFirst("^.*\\.","");
            if(!extension.matches("[a-zA-Z0-9]{1,12}"))extension="txt";
            bytes=content.getBytes(StandardCharsets.UTF_8);
        }
        if(bytes.length==0||bytes.length>20*1024*1024){r.ok(false);return;}
        String fname="ShuHengChat-"+UUID.randomUUID()+"."+extension;
        // Older Android cannot save directly into MediaStore without a broad
        // storage permission. Let the user select a single destination instead.
        if(op.equals("saveGeneratedImage")&&extension.equals("gif")&&Build.VERSION.SDK_INT<29){
            if(gifTarget!=null){r.ok(false);return;}
            gifTarget=r;gifBytes=bytes;
            try{
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("image/gif").putExtra(Intent.EXTRA_TITLE,fname),SAVE_GIF_DOCUMENT);
            }catch(Exception failure){gifTarget=null;gifBytes=null;r.ok(false);}
            return;
        }
        if(op.equals("saveGeneratedImage")&&Build.VERSION.SDK_INT>=29){
            ContentValues cols=new ContentValues();
            cols.put(MediaStore.Images.Media.DISPLAY_NAME,fname);
            cols.put(MediaStore.Images.Media.MIME_TYPE,"image/"+extension);
            cols.put(MediaStore.Images.Media.RELATIVE_PATH,"Pictures/ShuHeng Chat");
            cols.put(MediaStore.Images.Media.IS_PENDING,1);
            Uri u=getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI,cols);
            if(u==null){r.ok(false);return;}
            try{
                try(OutputStream out=getContentResolver().openOutputStream(u)){if(out==null)throw new IOException();out.write(bytes);}
                cols.clear();cols.put(MediaStore.Images.Media.IS_PENDING,0);getContentResolver().update(u,cols,null,null);r.ok(true);
            }catch(Exception e){getContentResolver().delete(u,null,null);r.ok(false);}
            return;
        }
        File f=transfer(fname);try(OutputStream out=new FileOutputStream(f)){out.write(bytes);}
        Uri u=TransferFiles.uri(f);
        if(op.equals("codeArtifactCopyImage")){
            grantUriPermission(getPackageName(),u,Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getSystemService(android.content.ClipboardManager.class).setPrimaryClip(ClipData.newUri(getContentResolver(),fname,u));r.ok(true);return;
        }
        Intent s=new Intent(Intent.ACTION_SEND).setType(getContentResolver().getType(u)).putExtra(Intent.EXTRA_STREAM,u)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        startActivity(Intent.createChooser(s,null));r.ok(true);
    }
}
