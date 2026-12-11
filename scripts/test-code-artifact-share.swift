import Foundation

@main enum CodeArtifactShareQA {
    static func main() {
        let name = CodeArtifactShare.filename
        precondition(name("绘图 code.SVG", "image/svg+xml") == "绘图 code.SVG")
        precondition(name("hello.html", "text/html") == "hello.html")
        precondition(name("test.swift", "text/plain") == "test.swift")
        precondition(name("original.txt", "text/plain") == "original.txt")
        precondition(name("diagram.mmd", "text/plain") == "diagram.mmd")
        precondition(name("preview.png", "image/png") == "preview.png")
        for invalid in ["../some.txt","folder/code.txt","C:\\malicious.txt","hidden\u{202E}.txt",
                        ".profile.txt","sad.txt.","code\0.txt","bad.ipa"] {
            precondition(name(invalid, "text/plain") == nil)
        }
        precondition(name("preview.svg", "image/png") == nil)
        precondition(name("code.png", "text/plain") == nil)
        precondition(name("code.svg", "text/html") == nil)
        let source = "<svg xmlns=\"http://www.w3.org/2000/svg\"><text>书蘅</text></svg>\n"
        precondition(String(data:CodeArtifactShare.sourceBytes(source)!,encoding:.utf8) == source)
        precondition(CodeArtifactShare.sourceBytes("") == nil)
        precondition(CodeArtifactShare.sourceBytes("x\0y") == nil)
        precondition(CodeArtifactShare.sourceBytes(String(repeating:"汉",count:400_000)) == nil)
        let pngFixture = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j6ioAAAAASUVORK5CYII="
        precondition(CodeArtifactShare.pngBase64(pngFixture) == CodeArtifactShare.pngBase64("data:image/png;base64,"+pngFixture))
        precondition(CodeArtifactShare.pngBase64(pngFixture)!.count > 32)
        for invalid in ["",pngFixture+"=",pngFixture+"\n","data:image/svg+xml;base64,"+pngFixture,"AAAA",
                        String(repeating:"A",count:CodeArtifactShare.maximumPNGBytes*2)] {
            precondition(CodeArtifactShare.pngBase64(invalid) == nil)
        }
        print("PASS code artifact share validation: safe leaf names/MIME, UTF-8 exactness/size, strict PNG base64/magic/size")
    }
}
