import Foundation

/// A child process that reports its error output line by line and stops when the task is cancelled.
enum Subprocess {
    struct Result: Sendable {
        let status: Int32
        let standardOutput: String
        let standardError: String
    }

    static func run(
        _ executable: URL,
        _ arguments: [String],
        environment: [String: String]? = nil,
        timeout: Duration? = nil,
        onErrorLine: (@Sendable (String) -> Void)? = nil
    ) async throws -> Result {
        let process = Process()
        let output = Pipe(), errors = Pipe()
        process.executableURL = executable
        process.arguments = arguments
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = errors
        if let environment { process.environment = environment }

        let handle = ProcessHandle(process)
        return try await withTaskCancellationHandler {
            let exit = AsyncStream<Int32> { continuation in
                process.terminationHandler = {
                    continuation.yield($0.terminationStatus)
                    continuation.finish()
                }
            }
            try process.run()

            let watchdog = timeout.map { limit in
                Task {
                    try await Task.sleep(for: limit)
                    handle.kill()
                }
            }
            defer { watchdog?.cancel() }

            async let standardOutput = read(output.fileHandleForReading, from: handle)
            async let standardError = read(errors.fileHandleForReading, from: handle, onLine: onErrorLine)
            let (out, err) = await (standardOutput, standardError)
            var status: Int32 = -1
            for await code in exit { status = code }
            try Task.checkCancellation()
            return Result(status: status, standardOutput: out, standardError: err)
        } onCancel: {
            handle.terminate()
        }
    }

    /// Blocking reads run on a thread of their own, so they never hold up the cooperative pool.
    /// Reading ends with the process, even when something it started still holds the pipe open.
    private static func read(_ file: FileHandle, from process: ProcessHandle, onLine: (@Sendable (String) -> Void)? = nil) async -> String {
        await withCheckedContinuation { continuation in
            let thread = Thread {
                var data = Data(), lineStart = 0
                while true {
                    let hasExited = !process.isRunning
                    var pipe = pollfd(fd: file.fileDescriptor, events: Int16(POLLIN), revents: 0)
                    if poll(&pipe, 1, 200) == 0 {
                        if hasExited { break } else { continue }
                    }
                    let chunk = file.availableData
                    if chunk.isEmpty { break }
                    data.append(chunk)
                    guard let onLine else { continue }
                    while let end = data[lineStart...].firstIndex(where: { $0 == 0x0A || $0 == 0x0D }) {
                        let line = String(decoding: data[lineStart..<end], as: UTF8.self).trimmingCharacters(in: .whitespaces)
                        if !line.isEmpty { onLine(line) }
                        lineStart = end + 1
                    }
                }
                continuation.resume(returning: String(decoding: data, as: UTF8.self))
            }
            thread.start()
        }
    }
}

/// `Process` is not Sendable, but these calls are safe from any thread.
private final class ProcessHandle: @unchecked Sendable {
    private let process: Process
    init(_ process: Process) { self.process = process }

    var isRunning: Bool { process.isRunning }

    func terminate() {
        if process.isRunning { process.terminate() }
    }

    /// For an interactive shell, which ignores `terminate()`.
    func kill() {
        if process.isRunning { Darwin.kill(process.processIdentifier, SIGKILL) }
    }
}
