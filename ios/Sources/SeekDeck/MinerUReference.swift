/// A MinerU task or batch identifier is opaque; production task IDs can have
/// 38 characters even though the documentation illustrates a standard UUID.
enum MinerUReference {
    static func isValid(_ id: String) -> Bool {
        (1...96).contains(id.utf8.count) && id.utf8.allSatisfy {
            (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95
        }
    }
}
