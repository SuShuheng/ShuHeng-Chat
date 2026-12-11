import Foundation

@main struct Check {
    static func main() throws {
        let old = try DeckWebDAVPath.root(base:"https://nas.example.test:8443/dav/",directory:"")
        let split = try DeckWebDAVPath.root(base:"https://nas.example.test:8443",directory:"/dav/")
        precondition(old == split, "Separating a saved endpoint must preserve its namespace")
        let nested = try DeckWebDAVPath.root(base:"https://nas.example.test/dav/",directory:"备份/聊天 记录")
        precondition(nested.path == "/dav/备份/聊天 记录/ShuHengChat-Sync-v1")
        let encoded = try DeckWebDAVPath.root(base:"https://nas.example.test/dav/",directory:"%E5%A4%87%E4%BB%BD/%E8%81%8A%E5%A4%A9%20%E8%AE%B0%E5%BD%95")
        precondition(nested == encoded)
        for path in ["../other","backup/..","backup/%2e%2e","a/%2f..","a/%5C..","https://other.test/dav","folder?pass=secret#x"] {
            do { _ = try DeckWebDAVPath.root(base:"https://nas.example.test/dav/",directory:path); preconditionFailure(path) }
            catch DeckWebDAVPath.Invalid.directory {}
        }
        for address in ["ftp://nas.example.test","https://name:password@nas.example.test/","https://nas.example.test/%2e%2e/","https://nas.example.test:0"] {
            do { _ = try DeckWebDAVPath.root(base:address,directory:""); preconditionFailure(address) }
            catch DeckWebDAVPath.Invalid.address {}
        }
        let upgrade = try DeckWebDAVPath.root(base:"http://nas.example.test:80/dav/",directory:"")
        precondition(upgrade.absoluteString=="https://nas.example.test/dav/ShuHengChat-Sync-v1/")
        let name="obj-"+String(repeating:"a",count:32)
        let origin=upgrade.appendingPathComponent(name)
        let canonical="/canonical/ShuHengChat-Sync-v1/"+name
        let signed="https://cdn.example.test/file?token=test-only"
        func target(_ location:String,_ code:Int=302,_ method:String="GET",_ item:String?=nil,_ anonymous:Bool=false)
            -> DeckWebDAVPath.RedirectMode? {
            DeckWebDAVPath.redirect(from:origin,location:location,status:code,method:method,
                                   name:item ?? name,anonymous:anonymous)?.1
        }
        precondition(target(canonical,308,"PUT") == .dav)
        precondition(target(canonical,302,"MKCOL") == .dav)
        precondition(target(canonical,303,"PUT")==nil)
        precondition(target(signed) == .anonymousDownload)
        precondition(target(signed,302,"GET","state.json")==nil)
        precondition(target(signed,307,"PUT")==nil)
        precondition(target("http://cdn.example.test/file?token=no")==nil)
        precondition(target("https://cdn.example.test/file")==nil)
        precondition(target("https://127.0.0.1/file?token=no")==nil)
        precondition(target("https://user@cdn.example.test/file?token=no")==nil)
        precondition(target("/canonical/%2e%2e/ShuHengChat-Sync-v1/"+name)==nil)
        precondition(target(canonical+"?token=no")==nil)
        precondition(target(canonical,302,"GET",nil,true)==nil)
        let isolated = try DeckWebDAVPath.root(base:"https://nas.example.test/dav/",directory:"",journal:true)
        precondition(isolated.lastPathComponent=="ShuHengChat-Sync-v2")
        precondition(DeckWebDAVPath.redirect(from:isolated,location:"/canonical/ShuHengChat-Sync-v2/",
            status:308,method:"PROPFIND",name:nil,anonymous:false)?.1 == .dav)
        precondition(DeckWebDAVPath.redirect(from:isolated,location:"/canonical/ShuHengChat-Sync-v1/",
            status:308,method:"PROPFIND",name:nil,anonymous:false)==nil)
        let date=ISO8601DateFormatter().date(from:"2026-12-10T07:22:24Z")!
        precondition(DeckLogFilename.make(version:"0.1.9",build:"25",date:date)=="ShuHengChat-0.1.9-25-2026-12-10T07-22-24Z.log")
        print("PASS: endpoint compatibility, encoding, rejected paths and log filename")
    }
}
