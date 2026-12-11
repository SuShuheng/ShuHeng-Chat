package top.sushuheng.seekdeck;

import android.app.Activity;
import android.content.*;
import android.database.Cursor;
import android.net.Uri;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.CancellationSignal;
import android.content.res.AssetFileDescriptor;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructPollfd;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.MimeTypeMap;
import androidx.core.content.FileProvider;
import org.json.*;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicInteger;

final class AttachmentPicker {
    static final int FIRST_REQUEST=5000, LAST_REQUEST=60000;
    private static final AtomicInteger NEXT=new AtomicInteger(FIRST_REQUEST+new Random().nextInt(1000));
    static final int MAX_FILES=10, MAX_CHUNK=192*1024;
    static final long MAX_FILE=200_000_000L, MAX_TOTAL=250L*1024*1024;
    static final String FAILURE="attachment-picker-failed", LARGE="attachment-too-large";
    private static final long PICK_TIMEOUT=5*60_000L, COPY_TIMEOUT=75_000L, LEASE=7*60_000L;
    // A wedged external Binder cannot prevent cleanup/bridged reads or accumulate queued copies.
    private static final ThreadPoolExecutor providerImports=new ThreadPoolExecutor(0,2,30,TimeUnit.SECONDS,new SynchronousQueue<>());
    // Camera consumes app-private local files only: a wedged SAF/provider must not poison it.
    private static final ThreadPoolExecutor cameraImports=new ThreadPoolExecutor(0,1,30,TimeUnit.SECONDS,new SynchronousQueue<>());
    private static final ThreadPoolExecutor signals=new ThreadPoolExecutor(0,2,30,TimeUnit.SECONDS,new SynchronousQueue<>());
    private static boolean pruned=false;
    private static final Set<String> liveSessions=new HashSet<>();
    private final MainActivity ui;
    private final File dir, cameraDir;
    private final ExecutorService disk=Executors.newSingleThreadExecutor();
    private final Object lock=new Object();
    // Paths are native-owned; the web side sees only opaque IDs.
    private final Map<String,Item> staged=new LinkedHashMap<>();
    private final Map<String,Runnable> leases=new HashMap<>();
    private long stagedBytes;
    private boolean closed;
    private Pick active;
    public static final class CameraFiles extends FileProvider {}

    AttachmentPicker(MainActivity ui){
        this.ui=ui;
        String session=UUID.randomUUID().toString();
        synchronized(AttachmentPicker.class){liveSessions.add(session);}
        dir=new File(new File(ui.getCacheDir(),"attachment-staging"),session);
        cameraDir=new File(new File(ui.getCacheDir(),"attachment-camera"),session);
        disk.execute(()->{
            synchronized(AttachmentPicker.class){
                if(!pruned){
                    // On the first activity of this process, earlier process sessions cannot still own IDs.
                    prune(dir.getParentFile());prune(cameraDir.getParentFile());pruned=true;
                }
            }
        });
    }
    private static void prune(File root){
        File[] children=root.listFiles();
        if(children==null)return;
        for(File f:children)if(f.isDirectory()&&f.getName().matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")&&!liveSessions.contains(f.getName()))clear(f);
    }
    private static void clear(File directory){
        File[] fs=directory.listFiles();
        if(fs!=null)for(File f:fs)if(f.isFile())f.delete();
        directory.delete();
    }
    static boolean owns(int code){return code>=FIRST_REQUEST&&code<=LAST_REQUEST;}
    private static final class Pick{
        final int code=NEXT.getAndUpdate(n->n>=LAST_REQUEST?FIRST_REQUEST:n+1);
        final String id, source;
        final MainActivity.Reply reply;
        final CancellationSignal signal=new CancellationSignal();
        final Set<File> paths=new HashSet<>();
        volatile boolean cancelled;
        boolean launched;
        File photo;
        Uri uri;
        Runnable timer;
        Future<?> copy;
        Pick(String id,String source,MainActivity.Reply reply){this.id=id;this.source=source;this.reply=reply;}
        void ensure()throws IOException{if(cancelled||Thread.currentThread().isInterrupted())throw new InterruptedIOException();}
    }
    void pick(JSONObject q,MainActivity.Reply reply){
        if(closed||!ui.resumed||ui.isFinishing()){reply.fail(FAILURE);return;}
        if(active!=null||ui.files!=null){reply.fail("attachment-picker-busy");return;}
        Object value=q.opt("source"), accept=q.opt("accept"), requestId=q.opt("requestId");
        if(!(value instanceof String)||!((String)value).matches("camera|photos|files")||
            (accept!=null&&(!(accept instanceof String)||((String)accept).length()>2048))||
            (requestId!=null&&(!(requestId instanceof String)||!((String)requestId).matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")))){reply.fail(FAILURE);return;}
        String id=requestId==null?UUID.randomUUID().toString():(String)requestId;
        synchronized(lock){if(staged.values().stream().anyMatch(item->item.owner.equals(id))){reply.fail(FAILURE);return;}}
        Pick pick=new Pick(id,(String)value,reply);
        active=pick;
        arm(pick,PICK_TIMEOUT);
        try{
            Intent i;
            if(pick.source.equals("camera")){
                if(!cameraDir.isDirectory()&&!cameraDir.mkdirs())throw new IOException();
                pick.photo=File.createTempFile("capture-", ".jpg",cameraDir);
                pick.uri=FileProvider.getUriForFile(ui,ui.getPackageName()+".attachment-camera",pick.photo);
                i=new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT,pick.uri);
                i.setClipData(ClipData.newRawUri("photo",pick.uri));
                i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION|Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }else if(pick.source.equals("photos")&&Build.VERSION.SDK_INT>=33){
                i=new Intent(MediaStore.ACTION_PICK_IMAGES).setType("image/*");
                i.putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX,MAX_FILES);
            }else{
                i=document(pick.source.equals("photos"),q.optString("accept"));
            }
            try{ui.startActivityForResult(i,pick.code);}
            catch(ActivityNotFoundException missing){
                if(pick.source.equals("photos")&&Build.VERSION.SDK_INT>=33)ui.startActivityForResult(document(true,""),pick.code);
                else throw missing;
            }
            pick.launched=true;
        }catch(ActivityNotFoundException e){abort(pick,pick.source.equals("camera")?"attachment-camera-unavailable":FAILURE);}
        catch(SecurityException e){abort(pick,pick.source.equals("camera")?"attachment-camera-denied":FAILURE);}
        catch(Exception e){abort(pick,FAILURE);}
    }
    private static Intent document(boolean imageOnly,String accept){
        Intent i=new Intent(Intent.ACTION_OPEN_DOCUMENT).setType(imageOnly?"image/*":"*/*").addCategory(Intent.CATEGORY_OPENABLE);
        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
        if(imageOnly)return i;
        Set<String> types=new LinkedHashSet<>();
        for(String s:accept.split(",")){
            String x=s.trim().toLowerCase(Locale.ROOT);
            if(x.startsWith("."))x=MimeTypeMap.getSingleton().getMimeTypeFromExtension(x.substring(1));
            if("*/*".equals(x)){types.clear();break;}
            if(x!=null&&x.matches("[a-z0-9][a-z0-9!#$&^_.+-]*/(?:[a-z0-9][a-z0-9!#$&^_.+-]*|\\*)"))types.add(x);
        }
        if(!types.isEmpty())i.putExtra(Intent.EXTRA_MIME_TYPES,types.toArray(new String[0]));
        return i;
    }
    private void arm(Pick pick,long duration){
        if(pick.timer!=null)ui.handler.removeCallbacks(pick.timer);
        pick.timer=()->abort(pick,FAILURE);
        ui.handler.postDelayed(pick.timer,duration);
    }
    private void finish(Pick pick){
        if(active==pick)active=null;
        if(pick.timer!=null)ui.handler.removeCallbacks(pick.timer);
        revokeCamera(pick);
        if(pick.photo!=null)pick.photo.delete();
    }
    private void abort(Pick pick,String code){
        if(active!=pick)return;
        pick.cancelled=true;
        if(pick.copy!=null)pick.copy.cancel(true);
        // Provider cancellation itself may call Binder. Never run it on the UI thread.
        try{signals.execute(pick.signal::cancel);}catch(RejectedExecutionException ignored){}
        if(pick.launched)try{ui.finishActivity(pick.code);}catch(Exception ignored){}
        synchronized(lock){for(File f:pick.paths)f.delete();}
        finish(pick);
        pick.reply.fail(code);
    }
    private void revokeCamera(Pick pick){
        if(pick.uri!=null)try{
            ui.revokeUriPermission(pick.uri,Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
        }catch(Exception ignored){}
        pick.uri=null;
    }
    void result(int code,int result,Intent data){
        final Pick pick=active;
        if(pick==null||pick.code!=code||!pick.launched)return;
        pick.launched=false;
        revokeCamera(pick);
        if(result!=Activity.RESULT_OK){
            finish(pick);pick.reply.ok(Transport.obj("files",new JSONArray())); return;
        }
        final Set<Uri> urls=new LinkedHashSet<>();
        if(pick.photo==null&&data!=null){
            ClipData list=data.getClipData();
            if(list!=null){
                if(list.getItemCount()>MAX_FILES){abort(pick,LARGE);return;}
                for(int j=0;j<list.getItemCount();j++)urls.add(list.getItemAt(j).getUri());
            }else if(data.getData()!=null)urls.add(data.getData());
        }
        arm(pick,COPY_TIMEOUT);
        try{
            ExecutorService lane=pick.photo==null?providerImports:cameraImports;
            pick.copy=lane.submit(()->copy(pick,urls));
        }catch(RejectedExecutionException unavailable){abort(pick,"attachment-picker-busy");}
    }
    private void copy(Pick pick,Set<Uri> urls){
        List<Item> additions=new ArrayList<>();
        try{
            pick.ensure();
            if(pick.photo==null&&urls.isEmpty())throw new IOException();
            long remaining;
            synchronized(lock){
                if(staged.size()+(pick.photo==null?urls.size():1)>MAX_FILES)throw new Limit();
                remaining=MAX_TOTAL-stagedBytes;
            }
            if(pick.photo!=null){
                long bytes=pick.photo.length();
                if(bytes>MAX_FILE||bytes>remaining)throw new Limit();
                if(!pick.photo.isFile()||bytes<4)throw new IOException();
                try(RandomAccessFile signature=new RandomAccessFile(pick.photo,"r")){
                    if(signature.readUnsignedShort()!=0xffd8)throw new IOException();

                }
                BitmapFactory.Options bounds=new BitmapFactory.Options();
                bounds.inJustDecodeBounds=true;
                BitmapFactory.decodeFile(pick.photo.getAbsolutePath(),bounds);
                if(bounds.outWidth<1||bounds.outHeight<1||!"image/jpeg".equals(bounds.outMimeType))throw new IOException();
                additions.add(stage(pick,new FileInputStream(pick.photo),null,"Photo-"+System.currentTimeMillis()+".jpg","image/jpeg",remaining));
            }else for(Uri uri:urls){
                pick.ensure();
                if(uri==null||!"content".equals(uri.getScheme())||uri.getAuthority()==null||
                   uri.getAuthority().startsWith(ui.getPackageName()+"."))throw new IOException();
                String type=ui.getContentResolver().getType(uri);
                String name=name(uri,pick);
                if(type==null||type.equals("application/octet-stream")){
                    String ext=MimeTypeMap.getFileExtensionFromUrl(name.replace(' ','_')).toLowerCase(Locale.ROOT);
                    String inferred=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                    if(inferred!=null)type=inferred;
                }
                if(type!=null)type=type.toLowerCase(Locale.ROOT);
                if(pick.source.equals("photos")&&(type==null||!type.startsWith("image/")))throw new IOException();
                try(AssetFileDescriptor afd=ui.getContentResolver().openAssetFileDescriptor(uri,"r",pick.signal)){
                    if(afd==null)throw new IOException();
                    pick.ensure();
                    long declared=afd.getDeclaredLength();
                    if(declared>MAX_FILE||declared>remaining)throw new Limit();
                    final Item item=stage(pick,afd.createInputStream(),afd.getFileDescriptor(),name,
                        type==null?"application/octet-stream":type,remaining);
                    remaining-=item.size;additions.add(item);
                }
            }
            ui.handler.post(()->publish(pick,additions));
        }catch(Exception e){
            for(Item item:additions)item.file.delete();
            ui.handler.post(()->abort(pick,e instanceof Limit?LARGE:FAILURE));
        }
    }
    private void publish(Pick pick,List<Item> additions){
        if(active!=pick||pick.cancelled){for(Item item:additions)item.file.delete();return;}
        JSONArray files=new JSONArray();
        synchronized(lock){
            for(Item item:additions){
                staged.put(item.id,item);stagedBytes+=item.size;
                files.put(Transport.obj("id",item.id,"name",item.name,"type",item.type,"size",item.size));
            }
        }
        renew(pick.id);
        finish(pick);
        pick.reply.ok(Transport.obj("files",files));
    }
    private void renew(String owner){
        Runnable previous=leases.remove(owner);
        if(previous!=null)ui.handler.removeCallbacks(previous);
        Runnable next=()->{leases.remove(owner);disk.execute(()->dropOwner(owner));};
        leases.put(owner,next);ui.handler.postDelayed(next,LEASE);
    }
    private void dropOwner(String owner){
        synchronized(lock){
            Iterator<Item> items=staged.values().iterator();
            while(items.hasNext()){
                Item item=items.next();
                if((owner==null||owner.equals(item.owner))&&(!item.file.exists()||item.file.delete())){
                    stagedBytes-=item.size;items.remove();
                }
            }
        }
    }
    void cancel(JSONObject q,MainActivity.Reply reply){
        String id=q.optString("requestId");
        if(closed||!id.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")){reply.ok(false);return;}
        Pick pick=active;
        if(pick!=null&&pick.id.equals(id))abort(pick,FAILURE);
        Runnable old=leases.remove(id);
        if(old!=null)ui.handler.removeCallbacks(old);
        disk.execute(()->{dropOwner(id);reply.ok(true);});
    }
    private String name(Uri uri,Pick pick)throws IOException{
        String name=null;
        try(Cursor c=ui.getContentResolver().query(uri,new String[]{OpenableColumns.DISPLAY_NAME},null,null,null,pick.signal)){
            if(c!=null&&c.moveToFirst())name=c.getString(0);
        }catch(RuntimeException ignored){}
        pick.ensure();
        return name==null?"attachment":name;
    }
    private Item stage(Pick pick,InputStream input,FileDescriptor descriptor,String name,String type,long remaining)throws Exception{
        if(input==null)throw new IOException();
        String id=UUID.randomUUID().toString();
        File path=new File(dir,id);
        long count=0;
        try(InputStream in=input){
            // A provider pipe may stay open and stop producing data. Poll before every nonblocking read.
            StructPollfd poll=null;
            if(descriptor!=null){
                int flags=Os.fcntlInt(descriptor,OsConstants.F_GETFL,0);
                Os.fcntlInt(descriptor,OsConstants.F_SETFL,flags|OsConstants.O_NONBLOCK);
                poll=new StructPollfd();poll.fd=descriptor;poll.events=(short)(OsConstants.POLLIN|OsConstants.POLLHUP);
            }
            FileOutputStream output;
            synchronized(lock){
                pick.ensure();
                if(!dir.isDirectory()&&!dir.mkdirs())throw new IOException();
                pick.paths.add(path);
                output=new FileOutputStream(path);
            }
            try(OutputStream out=output){
                int n;byte[] buffer=new byte[64*1024];
                while(true){
                    pick.ensure();
                    if(poll!=null&&Os.poll(new StructPollfd[]{poll},250)==0)continue;
                    if((n=in.read(buffer))==-1)break;
                    pick.ensure();
                    count+=n;
                    if(count>MAX_FILE||count>remaining)throw new Limit();
                    out.write(buffer,0,n);
                }
            }
            String safe=name.replaceAll("[\\p{Cntrl}/\\\\]","_").trim();
            if(safe.isEmpty()||safe.equals(".")||safe.equals(".."))safe="attachment";
            if(safe.length()>180)safe=safe.substring(0,140)+safe.substring(safe.length()-40);
            String mime=type.matches("[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*")?type:"application/octet-stream";
            return new Item(id,pick.id,safe,mime,path,count);
        }catch(Exception e){path.delete();throw e;}
    }
    void read(JSONObject q,MainActivity.Reply reply){
        if(closed){reply.fail(FAILURE);return;}
        String id=q.optString("id");
        long offset=q.optLong("offset",-1), length=q.optLong("length",-1);
        if(!id.matches("[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}")||offset<0||length<=0||length>MAX_CHUNK){reply.fail(FAILURE);return;}
        disk.execute(()->{
            Item item;
            synchronized(lock){item=staged.get(id);}
            if(item==null){reply.fail(FAILURE);return;}
            try(RandomAccessFile in=new RandomAccessFile(item.file,"r")){
                if(in.length()!=item.size||offset>item.size||length>item.size-offset)throw new IOException();
                byte[] data=new byte[(int)length];
                in.seek(offset);in.readFully(data);
                ui.handler.post(()->{if(!closed&&leases.containsKey(item.owner))renew(item.owner);});
                reply.ok(Transport.obj("data",Base64.encodeToString(data,Base64.NO_WRAP)));
            }catch(Exception e){reply.fail(FAILURE);}
        });
    }
    void release(JSONObject q,MainActivity.Reply reply){
        if(closed){reply.fail(FAILURE);return;}
        String id=q.optString("id");
        disk.execute(()->{
            synchronized(lock){
                Item item=staged.get(id);
                if(item!=null){
                    if(item.file.exists()&&!item.file.delete()){reply.ok(false);return;}
                    staged.remove(id);stagedBytes-=item.size;
                }
            }
            reply.ok(true);
        });
    }
    boolean busy(){return active!=null;}
    void reset(){
        Pick pick=active;
        if(pick!=null)abort(pick,FAILURE);
        for(Runnable timer:leases.values())ui.handler.removeCallbacks(timer);
        leases.clear();
        final List<Item> old;
        synchronized(lock){old=new ArrayList<>(staged.values());}
        disk.execute(()->{synchronized(lock){
            for(Item item:old)if(staged.get(item.id)==item&&(!item.file.exists()||item.file.delete())){
                staged.remove(item.id);stagedBytes-=item.size;
            }
        }});
    }
    void close(){
        closed=true;reset();
        disk.execute(()->{
            clear(dir);clear(cameraDir);
            synchronized(AttachmentPicker.class){liveSessions.remove(dir.getName());}
        });
        disk.shutdown();
    }
    private static final class Limit extends IOException {}
    private static final class Item{
        final String id,owner,name,type;
        final File file;
        final long size;
        Item(String id,String owner,String name,String type,File file,long size){
            this.id=id;this.owner=owner;this.name=name;this.type=type;this.file=file;this.size=size;
        }
    }
}
