package top.sushuheng.seekdeck;

/** Each frame owns its sticker, copy and tilt; the animation never gates page visibility. */
final class LaunchSequence {
    static final long FRAME_MS=1600;
    static final long TYPING_MS=750;
    static final long RETURN_GRACE_MS=120;
    static final long FAILURE_MS=15000;
    static final int COUNT=4;
    private static final String[][] COLD={
        {"正在打开聊天…","正在穿梭时间！","正在整理对话…","正在点亮页面！"},
        {"正在開啟聊天…","正在穿梭時間！","正在整理對話…","正在點亮頁面！"},
        {"Opening chat…","Traveling through time!","Gathering your chats…","Lighting up the page!"}
    };
    private static final String[][] WARM={
        {"正在回到页面~","正在穿梭时间！","正在找回对话…","正在点亮页面！"},
        {"正在回到頁面～","正在穿梭時間！","正在找回對話…","正在點亮頁面！"},
        {"Heading back to chat…","Traveling through time!","Gathering your chats…","Lighting up the page!"}
    };
    static int sticker(long ms){return (int)((Math.max(0,ms)/FRAME_MS)%COUNT);}
    static String caption(long ms,boolean returning,int locale){return (returning?WARM:COLD)[locale][sticker(ms)];}
    static String typed(String words,long ms,boolean reduceMotion){
        int n=words.codePointCount(0,words.length());
        if(reduceMotion||n<2)return words;
        int shown=1+(int)(Math.min(TYPING_MS,Math.max(0,ms)%FRAME_MS)*(n-1)/TYPING_MS);
        return words.substring(0,words.offsetByCodePoints(0,shown));
    }
    static float tilt(long ms,boolean reduceMotion){
        return reduceMotion?0f:(float)(Math.sin((Math.max(0,ms)%FRAME_MS)*Math.PI*2/FRAME_MS)*4);
    }
}
