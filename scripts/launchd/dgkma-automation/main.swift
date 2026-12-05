import Darwin
import Foundation

// Even a launch failure must leave a single aggregate result, without private data.
private func report(_ status: String, counter: String) {
    let date = DateFormatter()
    date.locale = Locale(identifier: "en_US_POSIX")
    date.calendar = Calendar(identifier: .gregorian)
    date.timeZone = TimeZone(identifier: "Asia/Seoul")
    date.dateFormat = "yyyy-MM-dd"
    let result: [String: Any] = ["date": date.string(from: Date()), "status": status, counter: 1]
    if let json = try? JSONSerialization.data(withJSONObject: result) {
        FileHandle.standardOutput.write(json + Data([10]))
    }
}

private func runWorkflow(readOnly: Bool) -> Int32 {
    guard let resources = Bundle.main.resourceURL else {
        report("failed", counter: "runnerErrors")
        return 1
    }
    let workflow = resources.appendingPathComponent("workflow", isDirectory: true)
    let script = workflow.appendingPathComponent(readOnly
        ? "scripts/rights-member-onboarding.mjs"
        : "scripts/dgkma-automation-daily.mjs")
    let job = Process()
    job.executableURL = URL(fileURLWithPath: "/opt/homebrew/bin/node")
    job.currentDirectoryURL = workflow
    job.arguments = [script.path] + (readOnly ? ["daily", "--block-kakao-writes"] : [])
    job.environment = [
        "DGKMA_AUTOMATION_APP": "1",
        "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
        "LOGNAME": NSUserName(),
        "USER": NSUserName(),
        "TMPDIR": FileManager.default.temporaryDirectory.path,
        "PATH": "/opt/homebrew/opt/python@3.14/libexec/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin",
        "TZ": "Asia/Seoul"
    ]
    job.standardInput = FileHandle.nullDevice
    job.standardOutput = FileHandle.standardOutput
    job.standardError = FileHandle.nullDevice
    do {
        try job.run()
        job.waitUntilExit()
    } catch {
        report("failed", counter: "runnerErrors")
        return 1
    }
    guard job.terminationReason == .exit else {
        report("failed", counter: "runnerErrors")
        return 1
    }
    return job.terminationStatus
}

let arguments = Array(CommandLine.arguments.dropFirst())
switch arguments {
case ["--daily"]:
    exit(runWorkflow(readOnly: false))
case [], ["--check"]:
    exit(runWorkflow(readOnly: true))
default:
    FileHandle.standardError.write(Data("사용법: --daily | --check\n".utf8))
    exit(64)
}
