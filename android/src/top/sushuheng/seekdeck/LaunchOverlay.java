package top.sushuheng.seekdeck;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Color;
import android.graphics.Typeface;
import android.os.SystemClock;
import android.view.Gravity;
import android.view.View;
import android.widget.*;
import java.util.Locale;

final class LaunchOverlay extends FrameLayout {
    private static final int[] STICKERS={
        R.drawable.resume_1,R.drawable.resume_2,R.drawable.resume_3,R.drawable.resume_4
    };
    private final ImageView sticker;
    private final TextView label;
    private final Button retry;
    private final LinearLayout content;
    private boolean returning,failed;
    private int locale,frame=-1;
    private long started;

    LaunchOverlay(Context context,Runnable reload){
        super(context);
        setVisibility(GONE);
        setClickable(true);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        content=new LinearLayout(context);
        content.setGravity(Gravity.CENTER);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setPadding(dp(20),dp(8),dp(20),dp(8));
        addView(content,new LayoutParams(-1,-2,Gravity.CENTER));
        sticker=new ImageView(context);
        sticker.setScaleType(ImageView.ScaleType.FIT_CENTER);
        sticker.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        content.addView(sticker,new LinearLayout.LayoutParams(dp(148),dp(148)));
        label=new TextView(context);
        label.setGravity(Gravity.CENTER);
        label.setTextSize(15);
        label.setTypeface(Typeface.create("sans-serif-medium",Typeface.NORMAL));
        label.setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        LinearLayout.LayoutParams textSize=new LinearLayout.LayoutParams(-1,-2);
        textSize.topMargin=dp(14);
        content.addView(label,textSize);
        retry=new Button(context);
        retry.setAllCaps(false);
        retry.setVisibility(GONE);
        retry.setOnClickListener(v->reload.run());
        content.addView(retry,new LinearLayout.LayoutParams(-2,-2));
    }
    private int dp(int n){return Math.round(n*getResources().getDisplayMetrics().density);}
    void colors(boolean dark){
        setBackgroundColor(dark?Color.rgb(20,20,22):Color.WHITE);
        label.setTextColor(dark?Color.rgb(177,179,187):Color.rgb(91,96,109));
    }
    void language(String preference){
        Locale current=getResources().getConfiguration().getLocales().get(0);
        locale="zh-TW".equals(preference)?1:"zh-CN".equals(preference)?0:"en-US".equals(preference)?2:
            !"zh".equals(current.getLanguage())?2:
            ("Hant".equals(current.getScript())||"TW".equals(current.getCountry())||"HK".equals(current.getCountry())||"MO".equals(current.getCountry()))?1:0;
        describe();
        if(failed)failure();
    }
    private String tr(String cn,String tw,String en){return locale==0?cn:locale==1?tw:en;}
    private void describe(){
        setContentDescription(failed?tr("聊天界面未能加载","無法載入聊天畫面","Could not load chat"):
            returning?tr("正在恢复聊天页面","正在恢復聊天頁面","Restoring chat"):
                tr("正在打开聊天界面","正在開啟聊天畫面","Opening chat"));
    }
    void show(boolean back){
        returning=back;failed=false;frame=-1;started=SystemClock.uptimeMillis();
        describe();
        retry.setVisibility(GONE);sticker.setVisibility(VISIBLE);
        setVisibility(VISIBLE);bringToFront();tick();
    }
    void dismiss(){setVisibility(GONE);removeCallbacks(animate);}
    void failure(){
        failed=true;
        removeCallbacks(animate);
        describe();
        sticker.setRotation(0);
        label.setText(getContentDescription());
        retry.setText(tr("重新加载","重新載入","Reload"));
        retry.setVisibility(VISIBLE);
        setVisibility(VISIBLE);bringToFront();
    }
    private final Runnable animate=this::tick;
    private void tick(){
        if(getVisibility()!=VISIBLE||getWindowVisibility()!=VISIBLE||failed)return;
        long ms=SystemClock.uptimeMillis()-started;
        boolean reduceMotion=!ValueAnimator.areAnimatorsEnabled();
        int next=LaunchSequence.sticker(ms);
        if(next!=frame){frame=next;sticker.setImageResource(STICKERS[next]);}
        sticker.setRotation(LaunchSequence.tilt(ms,reduceMotion));
        String text=LaunchSequence.typed(LaunchSequence.caption(ms,returning,locale),ms,reduceMotion);
        if(!text.contentEquals(label.getText()))label.setText(text);
        removeCallbacks(animate);postDelayed(animate,reduceMotion?200:42);
    }
    @Override protected void onSizeChanged(int w,int h,int ow,int oh){
        super.onSizeChanged(w,h,ow,oh);
        int side=Math.min(dp(148),Math.max(dp(44),Math.round(Math.min(w*.38f,h*.43f))));
        if(sticker!=null&&sticker.getLayoutParams().width!=side)
            sticker.setLayoutParams(new LinearLayout.LayoutParams(side,side));
    }
    @Override protected void onWindowVisibilityChanged(int visibility){
        super.onWindowVisibilityChanged(visibility);
        if(visibility==VISIBLE)post(animate);
        else removeCallbacks(animate);
    }
    @Override protected void onDetachedFromWindow(){removeCallbacks(animate);super.onDetachedFromWindow();}
}
