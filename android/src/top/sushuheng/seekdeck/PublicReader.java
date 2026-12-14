package top.sushuheng.seekdeck;

import java.io.*;
import java.net.*;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.net.ssl.*;

/**
 * A credential-free text reader, not a generic HTTP proxy. No URLConnection, cookie
 * jar, cache, redirects, scripts, client certificates or automatic subrequests.
 * The bridge checks session capability before and after this off-main-thread call.
 */
final class PublicReader {
    private static final int MAX_BODY = 400_000, MAX_HEADER = 16_384;
    private static final Pattern TARGET = Pattern.compile(
        "\\Ahttps://([A-Za-z0-9.-]{3,253})(/[A-Za-z0-9._~/-]*)?\\z");
    private static final ExecutorService WORK = new ThreadPoolExecutor(0, 2, 15,
        TimeUnit.SECONDS, new SynchronousQueue<Runnable>(), new ThreadFactory() {
        public Thread newThread(Runnable r) {
            Thread t = new Thread(r, "public-page"); t.setDaemon(true); return t;
        }
    });

    static String[] target(String url) {
        if (url == null || url.length() > 2048) return null;
        Matcher m = TARGET.matcher(url);
        if (!m.matches()) return null;
        String host = m.group(1).toLowerCase(Locale.ROOT);
        String path = m.group(2) == null ? "/" : m.group(2);
        String[] labels = host.split("\\.", -1);
        if (labels.length < 2 || path.contains("//") || path.contains("/.")) return null;
        for (String label : labels) {
            if (!label.matches("[a-z0-9-]{1,63}") || label.startsWith("-") ||
                label.endsWith("-") || label.startsWith("xn--")) return null;
        }
        String tld = labels[labels.length - 1];
        if (!tld.matches("[a-z]{2,63}") || Arrays.asList("local","localhost","internal",
            "localdomain","intranet","home","lan","arpa","onion","invalid","test","example").contains(tld)) return null;
        return new String[]{host,path};
    }

    static boolean routable(byte[] b) {
        if (b.length != 4) return false; // No IPv6, IPv4-mapped, NAT64 or scope IDs.
        int a=b[0]&255, c=b[1]&255, d=b[2]&255;
        return a!=0 && a!=10 && a!=127 && a<224 &&
            !(a==100 && c>=64 && c<=127) && !(a==169 && c==254) &&
            !(a==172 && c>=16 && c<=31) && !(a==192 && (c==0 || c==168 || (c==88 && d==99))) &&
            !(a==198 && (c==18 || c==19 || (c==51 && d==100))) &&
            !(a==203 && c==0 && d==113) && !(a==168 && c==63 && d==129 && (b[3]&255)==16);
    }

    static String read(String url) {
        String[] request = target(url);
        if (request == null || Thread.currentThread().isInterrupted()) return null;
        AtomicReference<Socket> active = new AtomicReference<>();
        Future<String> task = null;
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(8);
        try {
            task = WORK.submit(new Callable<String>() {
                public String call() throws Exception { return fetch(request[0], request[1], active, end); }
            });
            return task.get(8, TimeUnit.SECONDS);
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException | TimeoutException | RejectedExecutionException ignored) {
            // Do not propagate network exception messages (they may contain URLs).
        } finally {
            if (task != null) task.cancel(true);
            Socket socket = active.getAndSet(null);
            if (socket != null) try { socket.close(); } catch (IOException ignored) {}
        }
        return null;
    }

    private static int remaining(long end) throws InterruptedIOException {
        long millis = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime());
        if (millis < 1 || Thread.currentThread().isInterrupted()) throw new InterruptedIOException();
        return (int) millis;
    }

    private static String fetch(String host, String path, AtomicReference<Socket> active, long end)
        throws Exception {
        InetAddress chosen = null;
        // Absolute name, no search suffix. Only connect to an inspected binary address.
        for (InetAddress address : InetAddress.getAllByName(host + ".")) {
            if (!(address instanceof Inet4Address)) continue;
            if (!routable(address.getAddress())) return null;
            if (chosen == null) chosen = InetAddress.getByAddress(address.getAddress());
        }
        if (chosen == null) return null;
        SSLContext context = SSLContext.getInstance("TLS");
        context.init(new KeyManager[0], null, null);
        try (Socket raw = new Socket(Proxy.NO_PROXY)) {
            active.set(raw);
            raw.connect(new InetSocketAddress(chosen,443), remaining(end));
            raw.setSoTimeout(remaining(end));
            try (SSLSocket ssl = (SSLSocket)context.getSocketFactory().createSocket(raw, host, 443, true)) {
                SSLParameters params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                params.setServerNames(Collections.singletonList(new SNIHostName(host)));
                ssl.setSSLParameters(params);
                ssl.setSoTimeout(remaining(end));
                ssl.startHandshake();
                if (!chosen.equals(ssl.getInetAddress())) return null;
                String message = "GET "+path+" HTTP/1.0\r\nHost: "+host+
                    "\r\nAccept: text/html, text/plain\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n";
                remaining(end);
                ssl.getOutputStream().write(message.getBytes(StandardCharsets.US_ASCII));
                ByteArrayOutputStream reply = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                InputStream in = ssl.getInputStream();
                for (;;) {
                    ssl.setSoTimeout(remaining(end));
                    int n = in.read(buf);
                    if (n < 0) break;
                    if (n == 0 || reply.size() + n > MAX_HEADER + MAX_BODY) return null;
                    reply.write(buf, 0, n);
                }
                remaining(end);
                return decode(reply.toByteArray());
            }
        }
    }

    static String decode(byte[] bytes) {
        int split = -1;
        for (int i=0; i+3<bytes.length && i<MAX_HEADER; i++) {
            if (bytes[i]==13 && bytes[i+1]==10 && bytes[i+2]==13 && bytes[i+3]==10) {split=i; break;}
            if ((bytes[i]&255)>126 || bytes[i]==0) return null;
        }
        int size = bytes.length - split - 4;
        if (split<0 || size<=0 || size>MAX_BODY) return null;
        String[] lines = new String(bytes,0,split,StandardCharsets.US_ASCII).split("\r\n");
        if (!lines[0].matches("HTTP/1\\.[01] 200( [ -~]*)?")) return null;
        boolean typed=false, html=false, length=false;
        for (int i=1; i<lines.length; i++) {
            String h = lines[i].toLowerCase(Locale.ROOT);
            int colon = h.indexOf(':');
            if (colon<1 || !h.substring(0,colon).matches("[a-z0-9_-]+") || h.contains("\r") || h.contains("\n")) return null;
            String value=h.substring(colon+1).trim();
            switch (h.substring(0,colon)) {
                case "content-type":
                    if (typed || !value.matches("text/(html|plain)(;\\s*charset=(utf-8|us-ascii|\"utf-8\"))?")) return null;
                    typed=true; html=value.startsWith("text/html"); break;
                case "content-length":
                    if (length || !Integer.toString(size).equals(value)) return null;
                    length=true; break;
                case "content-encoding": if (!value.equals("identity")) return null; break;
                case "content-disposition": case "transfer-encoding": case "location": case "refresh": return null;
            }
        }
        if (!typed) return null;
        try {
            String body = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes,split+4,size)).toString();
            if (body.indexOf('\0')>=0) return null;
            String text=html ? plainText(body) : body.trim();
            return text.isEmpty()?null:text;
        } catch (java.nio.charset.CharacterCodingException badEncoding) { return null; }
    }

    // Lightweight reading projection only; result MUST be presented as plain text, never markup.
    private static String plainText(String body) {
        StringBuilder output = new StringBuilder();
        String hidden = null;
        for (int i=0; i<body.length();) {
            if (body.charAt(i)!='<') {if (hidden==null) output.append(body.charAt(i)); i++; continue;}
            if (body.startsWith("<!--",i)) {
                int end = body.indexOf("-->", i+4);
                if (end<0) break;
                i=end+3; continue;
            }
            int j = body.indexOf('>', i+1);
            if (j<0) break;
            int p=i+1;
            while (p<j && (body.charAt(p)=='/' || Character.isLetterOrDigit(body.charAt(p)))) p++;
            String tag=body.substring(i+1,p).toLowerCase(Locale.ROOT);
            if (hidden!=null) {
                if (tag.equals("/"+hidden)) hidden=null;
            } else if (tag.equals("script") || tag.equals("style") || tag.equals("head") ||
                       tag.equals("template") || tag.equals("noscript")) hidden=tag;
            else output.append(' ');
            i=j+1;
        }
        return output.toString().replace("&nbsp;"," ").replace("&quot;","\"").replace("&#39;","'")
            .replace("&lt;","<").replace("&gt;",">").replace("&amp;","&").replaceAll("\\s+"," ").trim();
    }
}
