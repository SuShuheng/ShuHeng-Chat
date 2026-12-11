import Foundation

@main struct Tests {
    static func main() throws {
        let root=URL(string:"https://dav.example.test:8443/shared/%E8%81%8A%E5%A4%A9/ShuHengChat-Sync-v2/")!
        let event="evt-"+String(repeating:"a",count:64)
        let other="evt-"+String(repeating:"b",count:64)
        let lib="lib-"+String(repeating:"c",count:32)
        let prefix="/shared/%E8%81%8A%E5%A4%A9/ShuHengChat-Sync-v2/"
        func listing(_ hrefs:[String])->Data {
            Data(("<d:multistatus xmlns:d=\"DAV:\">"+hrefs.map{"<d:response><d:href>"+$0+"</d:href></d:response>"}.joined()+"</d:multistatus>").utf8)
        }
        let names=try DeckWebDAVListing.names(listing([prefix, prefix+event, "https://dav.example.test:8443"+prefix+lib,
            "https://other.example.test:8443"+prefix+other,prefix+"sub/"+other,prefix+other+"/",
            prefix+"%2e%2e/"+other, prefix+"%2f"+other, prefix+"sample.txt",prefix+event]),at:root)
        precondition(names==[event,lib])
        let empty=try DeckWebDAVListing.inspect(listing([prefix]),at:root)
        precondition(empty.names.isEmpty && !empty.nonEmpty)
        for href in [prefix+"unrelated.txt",prefix+"sub/",prefix+"probe-"+String(repeating:"0",count:32)] {
            let blocked=try DeckWebDAVListing.inspect(listing([prefix,href]),at:root)
            precondition(blocked.names.isEmpty && blocked.nonEmpty)
        }
        for bytes in [listing([prefix+"sub/"]),Data("<html></html>".utf8),
                      Data("<!DOCTYPE x [<!ENTITY x 'bad'>]><x>&x;</x>".utf8),
                      Data("<d:multistatus xmlns:d=\"DAV:\">".utf8)] {
            do {_ = try DeckWebDAVListing.names(bytes,at:root);preconditionFailure("accepted invalid listing")}
            catch DeckWebDAVListing.Invalid.listing {}
        }
        print("PASS: scoped DAV directory discovery, duplicate entries, foreign and nested paths, malformed XML")
    }
}
