package top.sushuheng.seekdeck;

import java.lang.reflect.Field;
import java.util.concurrent.*;

public final class AttachmentImportLaneTest {
    private static ExecutorService lane(String name)throws Exception{
        Field f=Class.forName("top.sushuheng.seekdeck.AttachmentPicker").getDeclaredField(name);
        f.setAccessible(true);
        return (ExecutorService)f.get(null);
    }
    public static void main(String[] args)throws Exception{
        ExecutorService provider=lane("providerImports"),camera=lane("cameraImports");
        CountDownLatch started=new CountDownLatch(2),unblock=new CountDownLatch(1);
        Runnable stalled=()->{
            started.countDown();
            // Simulate a Binder provider that disregards interruption/cancellation.
            for(;;)try{unblock.await();break;}catch(InterruptedException ignored){}
        };
        try{
            Future<?> first=provider.submit(stalled),second=provider.submit(stalled);
            if(!started.await(3,TimeUnit.SECONDS))throw new AssertionError("Two provider workers did not start");
            first.cancel(true);second.cancel(true);
            try{
                provider.submit(()->{});
                throw new AssertionError("External lane was allowed to queue new work while saturated");
            }catch(RejectedExecutionException expected){}
            if(!"camera".equals(camera.submit(()->"camera").get(2,TimeUnit.SECONDS)))
                throw new AssertionError("Camera lane did not remain operational");
            System.out.println("PASS: installed APK camera lane remains independent when two providers ignore cancellation");
        } finally {
            unblock.countDown();provider.shutdown();camera.shutdown();
        }
    }
}
