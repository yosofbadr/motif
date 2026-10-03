import CoreServices
import Foundation

/// Reports when the index changes on disk, whoever changed it: an agent that
/// proposed a shortlist, Raycast, or `motif` in a terminal.
public enum IndexWatcher {
    public static func changes(in home: URL) -> AsyncStream<Void> {
        AsyncStream(bufferingPolicy: .bufferingNewest(1)) { continuation in
            let sink = Unmanaged.passRetained(Sink(continuation))
            var context = FSEventStreamContext(
                version: 0, info: sink.toOpaque(), retain: nil,
                release: { Unmanaged<Sink>.fromOpaque($0!).release() }, copyDescription: nil
            )
            let flags = kFSEventStreamCreateFlagFileEvents | kFSEventStreamCreateFlagUseCFTypes
            guard let stream = FSEventStreamCreate(nil, { _, info, count, paths, _, _ in
                let names = unsafeBitCast(paths, to: NSArray.self) as? [String] ?? []
                // The -shm file changes on reads too, so only the database and its log count.
                guard names.contains(where: { $0.hasSuffix("/motif.db") || $0.hasSuffix("/motif.db-wal") }) else { return }
                Unmanaged<Sink>.fromOpaque(info!).takeUnretainedValue().continuation.yield()
            }, &context, [home.path] as CFArray, FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.4, UInt32(flags)) else {
                sink.release()
                return continuation.finish()
            }
            FSEventStreamSetDispatchQueue(stream, .global(qos: .utility))
            FSEventStreamStart(stream)
            let handle = StreamHandle(stream: stream)
            continuation.onTermination = { _ in handle.stop() }
        }
    }

    private final class Sink: Sendable {
        let continuation: AsyncStream<Void>.Continuation
        init(_ continuation: AsyncStream<Void>.Continuation) { self.continuation = continuation }
    }

    private struct StreamHandle: @unchecked Sendable {
        let stream: FSEventStreamRef

        func stop() {
            FSEventStreamStop(stream)
            FSEventStreamInvalidate(stream)
            FSEventStreamRelease(stream)
        }
    }
}
