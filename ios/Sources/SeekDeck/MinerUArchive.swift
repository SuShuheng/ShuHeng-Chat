import Foundation
import zlib

/// Read one Markdown member in memory. Never extract arbitrary paths or fetch assets.
enum MinerUArchive {
    static let maxMarkdownBytes = 360_000
    static func markdown(_ zip: Data) throws -> String {
        func u16(_ n: Int) -> Int { Int(zip[n]) | Int(zip[n+1]) << 8 }
        func u32(_ n: Int) -> Int { u16(n) | u16(n+2) << 16 }
        guard zip.count >= 22,
              let end = stride(from: zip.count-22, through: max(0,zip.count-65_557), by: -1)
                  .first(where: { u32($0) == 0x06054b50 && $0+22+u16($0+20) == zip.count }),
              u16(end+4) == 0, u16(end+6) == 0, u16(end+8) == u16(end+10) else {
            throw MinerUDocument.Failure.invalidResult
        }
        let offset = u32(end+16), size = u32(end+12), count = u16(end+10)
        guard offset <= end, size <= end-offset, count <= 25_000 else { throw MinerUDocument.Failure.invalidResult }
        let centralEnd = offset + size
        var pos = offset
        var exact: [Int] = [], other: [Int] = []
        for _ in 0..<count {
            guard pos+46 <= centralEnd, u32(pos) == 0x02014b50 else { throw MinerUDocument.Failure.invalidResult }
            let len = u16(pos+28), next = pos+46+len+u16(pos+30)+u16(pos+32)
            guard next <= centralEnd else { throw MinerUDocument.Failure.invalidResult }
            if let path = String(data: zip[(pos+46)..<(pos+46+len)], encoding:.utf8),
               let name = path.split(separator:"/").last?.lowercased(), name.hasSuffix(".md") {
                if name == "full.md" { exact.append(pos) }
                else if !path.hasPrefix("__MACOSX/") { other.append(pos) }
            }
            pos = next
        }
        let candidates = exact.isEmpty ? other : exact
        guard candidates.count == 1, let i = candidates.first else { throw MinerUDocument.Failure.invalidResult }
        let flags = u16(i+8), method = u16(i+10), crc = u32(i+16), packed = u32(i+20), raw = u32(i+24), header = u32(i+42)
        guard raw <= maxMarkdownBytes else { throw MinerUDocument.Failure.resultTooLarge }
        guard raw > 0, (1...400_000).contains(packed), flags & 1 == 0, (method == 0 || method == 8),
              header+30 <= offset, u32(header) == 0x04034b50, u16(header+8) == method else {
            throw MinerUDocument.Failure.invalidResult
        }
        let start = header+30+u16(header+26)+u16(header+28)
        guard start <= offset, packed <= offset-start else { throw MinerUDocument.Failure.invalidResult }
        let payload = Data(zip[start..<(start+packed)])
        let output: Data
        if method == 0 {
            guard packed == raw else { throw MinerUDocument.Failure.invalidResult }
            output = payload
        } else {
            var stream = z_stream()
            guard inflateInit2_(&stream,-MAX_WBITS,ZLIB_VERSION,Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
                throw MinerUDocument.Failure.invalidResult
            }
            defer { inflateEnd(&stream) }
            var decoded = Data(count:raw)
            let status = payload.withUnsafeBytes { (input:UnsafeRawBufferPointer) in
                decoded.withUnsafeMutableBytes { (dest:UnsafeMutableRawBufferPointer) in
                    stream.next_in = UnsafeMutablePointer(mutating:input.bindMemory(to:UInt8.self).baseAddress!)
                    stream.avail_in = UInt32(packed)
                    stream.next_out = dest.bindMemory(to:UInt8.self).baseAddress!
                    stream.avail_out = UInt32(raw)
                    return inflate(&stream,Z_FINISH)
                }
            }
            guard status == Z_STREAM_END, stream.total_out == raw, stream.total_in == packed else {
                throw MinerUDocument.Failure.invalidResult
            }
            output = decoded
        }
        let check = output.withUnsafeBytes { (buffer:UnsafeRawBufferPointer) in
            crc32(0,buffer.bindMemory(to:UInt8.self).baseAddress,UInt32(buffer.count))
        }
        guard check == crc, let result = String(data:output,encoding:.utf8) else { throw MinerUDocument.Failure.invalidResult }
        guard !result.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { throw MinerUDocument.Failure.noText }
        return result
    }
}
