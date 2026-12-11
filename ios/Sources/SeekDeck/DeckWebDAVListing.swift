import Foundation
#if canImport(FoundationXML)
import FoundationXML
#endif

/// Untrusted DAV XML is used only for names. Hosts and paths from hrefs are
/// never used directly to issue requests.
enum DeckWebDAVListing {
    enum Invalid: Error { case listing }
    static let byteLimit = 8 * 1024 * 1024
    static let nameLimit = 50_000

    static func names(_ data:Data, at root:URL) throws -> [String] {
        try inspect(data, at: root).names
    }

    static func inspect(_ data:Data, at root:URL) throws -> (names:[String], nonEmpty:Bool) {
        guard !data.isEmpty, data.count<=byteLimit,
              let xml=String(data:data,encoding:.utf8),
              !xml.contains("\0"),
              xml.range(of:"<!DOCTYPE",options:.caseInsensitive)==nil,
              xml.range(of:"<!ENTITY",options:.caseInsensitive)==nil,
              let rootURL=URLComponents(url:root,resolvingAgainstBaseURL:false)
        else {throw Invalid.listing}
        let reader=Reader(rootURL)
        let parser=XMLParser(data:Data(xml.utf8))
        parser.shouldProcessNamespaces=true
        parser.shouldResolveExternalEntities=false
        parser.delegate=reader
        guard parser.parse(),reader.sawRoot,reader.sawCollection,reader.stack.isEmpty,!reader.invalid
        else {throw Invalid.listing}
        return (reader.objects.sorted(), reader.nonEmpty)
    }

    private final class Reader:NSObject,XMLParserDelegate {
        let root:URLComponents
        let parent:[String]
        var stack:[String]=[]
        var sawRoot=false, sawCollection=false,invalid=false
        var href:String?,text=""
        var objects=Set<String>()
        var nonEmpty=false, responses=0

        init(_ root:URLComponents) {
            self.root=root
            self.parent=root.percentEncodedPath.split(separator:"/").compactMap{String($0).removingPercentEncoding}
        }

        func parser(_ parser:XMLParser,didStartElement name:String,namespaceURI ns:String?,qualifiedName _:String?,
                    attributes attributeDict:[String:String]) {
            guard stack.count<48 else {invalid=true;parser.abortParsing();return}
            let node=ns=="DAV:" ? name : ""
            if stack.isEmpty {
                guard node=="multistatus",!sawRoot else {invalid=true;parser.abortParsing();return}
                sawRoot=true
            }
            stack.append(node)
            if stack==["multistatus","response"] {href=nil}
            if stack==["multistatus","response","href"] {text=""}
        }

        func parser(_ parser:XMLParser,foundCharacters string:String) {
            if stack==["multistatus","response","href"] {
                guard text.utf8.count+string.utf8.count<=8192 else {invalid=true;parser.abortParsing();return}
                text+=string
            }
        }

        func parser(_ parser:XMLParser,didEndElement name:String,namespaceURI ns:String?,qualifiedName _:String?) {
            if stack==["multistatus","response","href"] {
                if href != nil {invalid=true;parser.abortParsing();return}
                href=text.trimmingCharacters(in:.whitespacesAndNewlines)
            }
            if stack==["multistatus","response"] {
                responses += 1
                if responses>DeckWebDAVListing.nameLimit {invalid=true;parser.abortParsing();return}
                if let href {accept(href)} else {nonEmpty=true}
            }
            _=stack.popLast()
            if objects.count>DeckWebDAVListing.nameLimit {invalid=true;parser.abortParsing()}
        }

        private func accept(_ href:String) {
            guard !href.isEmpty,!href.contains("\\"),
                  let url=URL(string:href,relativeTo:root.url)?.absoluteURL,
                  let u=URLComponents(url:url,resolvingAgainstBaseURL:false),
                  u.scheme?.lowercased()==root.scheme?.lowercased(),
                  u.host?.lowercased()==root.host?.lowercased(),
                  (u.port ?? 443)==(root.port ?? 443),
                  u.user==nil,u.password==nil,u.query==nil,u.fragment==nil
            else {nonEmpty=true;return}
            let pieces=u.percentEncodedPath.split(separator:"/")
            let decoded=pieces.compactMap{String($0).removingPercentEncoding}
            guard decoded.count==pieces.count,
                  !decoded.contains(where:{$0=="." || $0==".." || $0.contains("/") || $0.contains("\\")})
            else {nonEmpty=true;return}
            if decoded==parent {sawCollection=true;return}
            nonEmpty=true
            guard decoded.count==parent.count+1,decoded.starts(with:parent),
                  !u.percentEncodedPath.hasSuffix("/"),let name=decoded.last,
                  name.range(of:#"^(evt-[0-9a-f]{64}|lib-[0-9a-f]{32})$"#,options:.regularExpression) != nil
            else {return}
            objects.insert(name)
        }
    }
}
