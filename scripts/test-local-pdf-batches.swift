import Foundation
@main struct Tests {
    static func main() {
        precondition(MinerUReference.isValid("a90e6ab6-44f3-4554-b459-b62fe4c6b43605"))
        precondition(MinerUReference.isValid("a90e6ab6-44f3-4554-b459-b62fe4c6b43605xy"))
        precondition(!MinerUReference.isValid("../other-task") && !MinerUReference.isValid("a%2fb") &&
                     !MinerUReference.isValid("a?token") && !MinerUReference.isValid("a#b") &&
                     !MinerUReference.isValid("测试") && !MinerUReference.isValid(""))
        var pages = LocalPDFBatches()
        for index in 33...157 { precondition(pages.append(page:index,text:index==75 ? "" : "Value for page \(index)")) }
        let all=pages.result()
        precondition(pages.foundText)
        precondition(all.count==8)
        precondition(all.first?["firstPage"] as? Int == 33)
        precondition(all.last?["lastPage"] as? Int == 157)
        for (first, second) in zip(all,all.dropFirst()) {
            precondition((first["lastPage"] as! Int)+1 == (second["firstPage"] as! Int))
        }
        let combined=all.map { $0["text"] as! String }.joined(separator:"\n")
        precondition(combined.contains("Page 75:\n[No text recognized"))
        precondition(combined.contains("Page 157:\nValue for page 157"))
        var dense=LocalPDFBatches()
        for index in 1...10 { precondition(dense.append(page:index,text:String(repeating:"中",count:20_000))) }
        precondition(!dense.append(page:11,text:String(repeating:"中",count:100_000)))
        precondition(dense.result().count==10)
        print("PASS original page numbers, all 125 pages, missing-text markers, split boundaries, no silent cutoff")
    }
}
