package top.sushuheng.seekdeck;

/** Run on the QA emulator against the built APK, without accessing a gateway. */
public final class MagpieSearchRouteTest {
    private static void route(String base,String expected)throws Exception {
        String actual=Transport.magpieSearchRoute(base);
        if(!expected.equals(actual))throw new AssertionError(actual+" != "+expected);
    }
    public static void main(String[] args)throws Exception {
        String mcp="/mcp/magpie/web-search";
        route("https://v1","https://v1"+mcp);
        route("https://messages","https://messages"+mcp);
        route("https://magpie.example/","https://magpie.example"+mcp);
        route("https://magpie.example:3425/gateway/v1","https://magpie.example:3425/gateway"+mcp);
        route("https://magpie.example/gateway/v1/chat/completions","https://magpie.example/gateway"+mcp);
        route("https://magpie.example/v1/responses","https://magpie.example"+mcp);
        System.out.println("PASS: Magpie route preserves configured host and port, removes model API path suffixes only.");
    }
}
