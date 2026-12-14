#!/usr/bin/env bash
# Offline parity tests for the pinned public reader. No websites or credentials needed.
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d -t shchat-readtest.XXXXXXXX)
trap 'rm -rf -- "$tmp"' EXIT
cat > "$tmp/Test.java" <<'JAVA'
package top.sushuheng.seekdeck;
import java.nio.charset.StandardCharsets;
class Test {
    static void check(boolean ok) {if (!ok) throw new AssertionError();}
    static String decode(String headers, String body) {
        return PublicReader.decode(("HTTP/1.1 200 OK\r\n"+headers+"\r\n\r\n"+body).getBytes(StandardCharsets.UTF_8));
    }
    public static void main(String[] args) throws Exception {
        check(PublicReader.target("https://www.example.org/docs/v1.2/")!=null);
        check(PublicReader.target("https://EXAMPLE.org")[1].equals("/"));
        for (String bad : new String[]{"http://foo.com","https://127.0.0.1/","https://[::1]/","https://127.1/","https://example.org:123/","https://foo.local/","https://secret@example.org/","https://example.org/?key=x","https://example.org/#x","https://example.org/..","https://example.org/\r\n","https://example.org/%20","https://example.org//a","https://example.org/\\","file:///tmp/a","https://local.host.localhost/"}) {
            check(PublicReader.target(bad)==null && PublicReader.read(bad)==null);
        }
        for(String ip : new String[]{"0.0.0.0","10.2.3.4","127.0.0.1","192.168.2.4","169.254.169.254","172.31.0.0","100.64.0.0","192.0.2.0","198.18.0.0","203.0.113.1","168.63.129.16","255.255.255.255","::1"}) {
            check(!PublicReader.routable(java.net.InetAddress.getByName(ip).getAddress()));
        }
        check(PublicReader.routable(new byte[]{1,1,1,1}));
        String html = "Content-Type: text/html; charset=UTF-8";
        String body = "<head>private</head><b>hello</b><!--x--><script>alert(1)</script><style>code</style>世界";
        check("hello 世界".equals(decode(html,body)));
        check("ABC".equals(decode("Content-Type: text/plain\r\nContent-Length: 3", "ABC")));
        check(PublicReader.decode(("HTTP/1.1 302 Found\r\n"+html+"\r\n\r\nabc").getBytes(StandardCharsets.UTF_8))==null);
        for (String h : new String[]{"Content-Type: application/javascript",html+"\r\nLocation: /",html+"\r\nTransfer-Encoding: chunked",html+"\r\n"+html,html+"\r\nContent-Length: 99",html+"\r\nContent-Encoding: gzip",html+"\r\n Refresh: 1"}) check(decode(h,"abc")==null);
        check(decode(html, new String(new char[400001]).replace('\0','a'))==null);
        System.out.println("PASS Android public-reader URL, IPv4, framing, MIME, byte cap, text projection");
    }
}
JAVA
javac --release 8 -d "$tmp" android/src/top/sushuheng/seekdeck/PublicReader.java "$tmp/Test.java"
java -cp "$tmp" top.sushuheng.seekdeck.Test

cat > "$tmp/main.swift" <<'SWIFT'
import Foundation
func decode(_ headers: String, _ body: String) -> String? {
    PublicReader.decode(Data("HTTP/1.1 200 OK\r\n\(headers)\r\n\r\n\(body)".utf8))
}
precondition(PublicReader.target("https://www.example.org/docs/v1.2/") != nil)
precondition(PublicReader.target("https://EXAMPLE.org")?.path == "/")
for invalid in ["http://foo.com","https://127.0.0.1/","https://[::1]/","https://127.1/","https://example.org:123/","https://foo.local/","https://secret@example.org/","https://example.org/?key=x","https://example.org/#x","https://example.org/..","https://example.org/\r\n","https://example.org/%20","https://example.org//a","https://example.org/\\","file:///tmp/a","https://local.host.localhost/"] {
    precondition(PublicReader.target(invalid) == nil)
}
let addresses: [[UInt8]] = [[0,0,0,0],[10,2,3,4],[127,0,0,1],[192,168,2,4],[169,254,169,254],[172,31,0,0],[100,64,0,0],[192,0,2,0],[198,18,0,0],[203,0,113,1],[168,63,129,16],[255,255,255,255],[0,1]]
for ip in addresses { precondition(!PublicReader.routable(ip)) }
precondition(PublicReader.routable([1,1,1,1]))
let html = "Content-Type: text/html; charset=UTF-8"
let body = "<head>private</head><b>hello</b><!--x--><script>alert(1)</script><style>code</style>世界"
precondition(decode(html,body) == "hello 世界")
precondition(decode("Content-Type: text/plain\r\nContent-Length: 3","ABC") == "ABC")
precondition(PublicReader.decode(Data("HTTP/1.1 302 Found\r\n\(html)\r\n\r\nabc".utf8)) == nil)
for h in ["Content-Type: application/javascript",html+"\r\nLocation: /",html+"\r\nTransfer-Encoding: chunked",html+"\r\n"+html,html+"\r\nContent-Length: 99",html+"\r\nContent-Encoding: gzip",html+"\r\n Refresh: 1"] { precondition(decode(h,"abc") == nil) }
precondition(decode(html,String(repeating:"a",count:400001)) == nil)
print("PASS Swift public-reader URL, IPv4, framing, MIME, byte cap, text projection")
SWIFT
swiftc ios/Sources/SeekDeck/PublicReader.swift "$tmp/main.swift" -o "$tmp/tests"
"$tmp/tests"
