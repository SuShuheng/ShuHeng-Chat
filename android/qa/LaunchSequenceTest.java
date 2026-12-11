package top.sushuheng.seekdeck;

public final class LaunchSequenceTest {
    private static void yes(boolean ok) { if (!ok) throw new AssertionError(); }
    public static void main(String[] args) {
        yes(LaunchSequence.sticker(-1)==0);
        yes(LaunchSequence.sticker(1599)==0);
        yes(LaunchSequence.sticker(1600)==1);
        yes(LaunchSequence.sticker(6399)==3);
        yes(LaunchSequence.sticker(6400)==0);
        for(int locale=0;locale<3;locale++){
            yes(!LaunchSequence.caption(0,false,locale).equals(LaunchSequence.caption(0,true,locale)));
            for(int frame=0;frame<4;frame++){
                long start=frame*LaunchSequence.FRAME_MS;
                String copy=LaunchSequence.caption(start,true,locale);
                yes(LaunchSequence.typed(copy,start,false).codePointCount(0,LaunchSequence.typed(copy,start,false).length())==1);
                yes(LaunchSequence.typed(copy,start+749,true).equals(copy));
                yes(LaunchSequence.typed(copy,start+750,false).equals(copy));
            }
        }
        yes(LaunchSequence.typed("🌸返回",0,false).equals("🌸"));
        yes(LaunchSequence.tilt(400,false)==4);
        yes(LaunchSequence.tilt(400,true)==0);
        System.out.println("LaunchSequence: paired frames, locale, typing, motion passed");
    }
}
