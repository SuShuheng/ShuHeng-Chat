import Foundation

@main struct TestChatPreflight {
    @MainActor static func main() async throws {
        var attempts = 0
        var waits: [Duration] = []
        var retryCount = 0
        let value = try await DeckChatPreflight.open(isCurrent:{true},pause:{waits.append($0)},onRetry:{_ in retryCount += 1}) {
            attempts += 1
            if attempts < 3 { throw DeckChatPreflight.Failure(original:URLError(.cannotConnectToHost),provenUnsent:true) }
            return "headers"
        }
        precondition(value=="headers" && attempts==3 && retryCount==2 && waits==[.milliseconds(550),.milliseconds(1400)])
        for (code,proof) in [(URLError.Code.networkConnectionLost,true),(.timedOut,true),(.secureConnectionFailed,true),
                             (.notConnectedToInternet,false),(.dnsLookupFailed,false),(.cannotFindHost,false)] {
            attempts=0
            do {
                let _: Int = try await DeckChatPreflight.open(isCurrent:{true},pause:{_ in fatalError("unsafe wait")},onRetry:{_ in fatalError("unsafe retry")}) {
                    attempts += 1
                    throw DeckChatPreflight.Failure(original:URLError(code),provenUnsent:proof)
                }
                fatalError("expected network failure")
            } catch let error as URLError { precondition(error.code==code && attempts==1) }
        }
        attempts=0
        do {
            let _: Int = try await DeckChatPreflight.open(isCurrent:{true},pause:{_ in},onRetry:{_ in}) {
                attempts += 1
                throw DeckChatPreflight.Failure(original:URLError(.notConnectedToInternet),provenUnsent:true)
            }
            fatalError("expected budget exhaustion")
        } catch let error as URLError { precondition(error.code == .notConnectedToInternet && attempts==3) }
        attempts=0
        var isCurrent=true
        do {
            let _: Int = try await DeckChatPreflight.open(isCurrent:{isCurrent},pause:{_ in isCurrent=false},onRetry:{_ in}) {
                attempts += 1
                throw DeckChatPreflight.Failure(original:URLError(.notConnectedToInternet),provenUnsent:true)
            }
            fatalError("expected cancellation")
        } catch is CancellationError { precondition(attempts==1) }
        func drain(status:Int?=200,sse:Bool=true,current:Bool=true,cancelled:Bool=false,bytes:Int=40,durable:Bool=true)->Bool{
            DeckChatPreflight.canDrainInterruptedTail(durable:durable,status:status,sse:sse,current:current,cancelled:cancelled,bytes:bytes)
        }
        precondition(drain())
        precondition(!drain(status:500) && !drain(status:nil) && !drain(sse:false))
        precondition(!drain(cancelled:true) && !drain(current:false) && !drain(bytes:0) && !drain(durable:false))
        print("PASS preflight: proven-unsent bounded retries, backoff, ambiguous failure protection and stale-request cancellation")
    }
}
