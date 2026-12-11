package top.sushuheng.seekdeck;
import android.app.*;
import android.content.*;
import android.os.*;

public final class GenerationService extends Service {
    public static final int ID=201;
    @Override public IBinder onBind(Intent i){return null;}
    @Override public int onStartCommand(Intent i,int flags,int startId){
        NotificationManager nm=getSystemService(NotificationManager.class);
        nm.createNotificationChannel(new NotificationChannel("generation","后台对话与生图",NotificationManager.IMPORTANCE_LOW));
        PendingIntent show=PendingIntent.getActivity(this,0,new Intent(this,MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),PendingIntent.FLAG_IMMUTABLE);
        startForeground(ID,new Notification.Builder(this,"generation").setSmallIcon(android.R.drawable.stat_notify_sync)
            .setContentTitle("书蘅 Chat").setContentText("正在处理对话或图片任务").setContentIntent(show)
            .setShowWhen(false).setOnlyAlertOnce(true).setVisibility(Notification.VISIBILITY_PRIVATE).setOngoing(true).build());
        return START_NOT_STICKY;
    }
    @Override public void onTimeout(int startId,int type){Transport.interrupt();stopSelf(startId);}
}
