import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
@main struct Tests {
    static func main() {
        let url=URL(string:"https://mineru.oss-cn-shanghai.aliyuncs.com/agent/test.pdf?Signature=a%2Bb%2F%3D")!
        let request=MinerUUpload.request(url,timeout:90)
        precondition(request.httpMethod=="PUT")
        precondition(request.url?.absoluteString==url.absoluteString)
        precondition(request.value(forHTTPHeaderField:"Content-Type")=="")
        precondition(request.value(forHTTPHeaderField:"Authorization")==nil)
        precondition(request.value(forHTTPHeaderField:"Cookie")==nil)
        precondition(MinerUUpload.rejection(status:403,body:Data("<Error><Code>SignatureDoesNotMatch</Code><StringToSign>SECRET</StringToSign></Error>".utf8)) == .uploadSignatureRejected)
        precondition(MinerUUpload.rejection(status:403,body:Data("<Error><Message>Request has expired.</Message></Error>".utf8)) == .uploadExpired)
        precondition(MinerUUpload.rejection(status:403,body:Data("<Error><Code>AccessDenied</Code></Error>".utf8)) == .uploadForbidden)
        precondition(MinerUUpload.rejection(status:307,body:Data()) == .uploadRedirect)
        precondition(MinerUUpload.rejection(status:503,body:Data()) == .uploadServerError)
        print("PASS MinerU signed PUT request, empty MIME header, no authorization or cookies, redacted storage errors")
    }
}
