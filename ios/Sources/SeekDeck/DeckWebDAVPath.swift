import Foundation

/// Pure URL construction; no network access. The directory is relative to
/// the DAV endpoint, not relative to the server origin.
enum DeckWebDAVPath {
    static let store = "ShuHengChat-Sync-v1"
    static let journalStore = "ShuHengChat-Sync-v2"
    enum Invalid: Error { case address, directory }

    private static func allowed(_ component:String) -> Bool {
        !component.isEmpty && component != "." && component != ".." &&
        !component.contains("/") && !component.contains("\\") &&
        !component.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains)
    }

    static func root(base raw:String,directory:String,journal:Bool=false) throws -> URL {
        guard raw.utf8.count <= 2048,
              var parts=URLComponents(string:raw.trimmingCharacters(in:.whitespacesAndNewlines)),
              ["https","http"].contains(parts.scheme?.lowercased() ?? ""), let host=parts.host,!host.isEmpty,
              parts.user==nil,parts.password==nil,parts.query==nil,parts.fragment==nil,
              parts.port.map({(1...65535).contains($0)}) ?? true,
              !parts.percentEncodedPath.split(separator:"/").contains(where:{
                  guard let component=String($0).removingPercentEncoding else {return true}
                  return !allowed(component)
              }) else {throw Invalid.address}
        // HTTP is accepted as input only: never put credentials or data on
        // plaintext transport, or relax TLS validation for any app traffic.
        if parts.scheme?.lowercased()=="http" {
            parts.scheme="https"
            if parts.port==80 {parts.port=nil}
        }
        guard let base=parts.url else {throw Invalid.address}
        let path=directory.trimmingCharacters(in:.whitespacesAndNewlines)
        guard path.utf8.count <= 1024,!path.contains("://"),!path.contains("?"),!path.contains("#") else {throw Invalid.directory}
        let items=path.split(separator:"/",omittingEmptySubsequences:true)
        guard items.count<=24 else {throw Invalid.directory}
        var resolved=base
        for item in items {
            let input=String(item)
            // Accept both literal Unicode and the once-escaped segments copied
            // from a URL. Decoded separators and traversal are still invalid.
            let component=input.removingPercentEncoding ?? input
            guard allowed(component),component.utf8.count<=255 else {throw Invalid.directory}
            resolved.appendPathComponent(component,isDirectory:true)
        }
        return resolved.appendingPathComponent(journal ? journalStore : store,isDirectory:true)
    }

    enum RedirectMode: Equatable { case dav, anonymousDownload }

    static func redirect(from source:URL, location:String, status:Int, method:String,
                         name:String?, anonymous:Bool) -> (URL, RedirectMode)? {
        guard [301,302,303,307,308].contains(status),
              status != 303 || method == "GET",
              !location.isEmpty, location.utf8.count <= 8192,
              !location.contains("\\"),
              !location.unicodeScalars.contains(where:CharacterSet.controlCharacters.contains),
              let destination=URL(string:location,relativeTo:source)?.absoluteURL,
              let next=URLComponents(url:destination,resolvingAgainstBaseURL:false),
              let host=next.host?.lowercased(), !host.isEmpty,
              next.scheme?.lowercased()=="https",next.user==nil,next.password==nil,next.fragment==nil,
              next.port.map({(1...65535).contains($0)}) ?? true else {return nil}
        let sameOrigin=host==source.host?.lowercased() && (next.port ?? 443)==(source.port ?? 443)
        if sameOrigin && !anonymous {
            let storeComponent=source.pathComponents.contains(journalStore) ? journalStore : store
            let tail=[storeComponent]+(name.map{[$0]} ?? [])
            let segments=next.percentEncodedPath.split(separator:"/").compactMap{String($0).removingPercentEncoding}
            guard next.query==nil,segments.count==next.percentEncodedPath.split(separator:"/").count,
                  segments.allSatisfy(allowed), Array(segments.suffix(tail.count))==tail else {return nil}
            return (destination,.dav)
        }
        // Cross-origin redirects are only for authenticated DAV GETs of
        // encrypted objects or disposable probes, never for state or writes.
        guard method=="GET",name.map({$0.hasPrefix("obj-") || $0.hasPrefix("probe-") || $0.hasPrefix("evt-") || $0.hasPrefix("lib-")})==true,
              (next.port ?? 443)==443,host.contains("."),!host.hasSuffix(".local"),
              !host.allSatisfy({$0.isNumber || $0=="."}), next.query?.isEmpty==false else {return nil}
        return (destination,.anonymousDownload)
    }
}
