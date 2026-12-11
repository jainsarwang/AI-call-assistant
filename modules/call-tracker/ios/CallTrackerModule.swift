import ExpoModulesCore
import CallKit

// iOS does NOT expose phone numbers or the system call log to third-party apps.
// CXCallObserver only reports call state while the app process is alive, so we
// build our own history (type + timestamp + duration) from those events.
public class CallTrackerModule: Module, CXCallObserverDelegate {
  private static let historyKey = "callHistory.v1"
  private let observer = CXCallObserver()
  private var active: [UUID: (start: Date, connected: Date?, outgoing: Bool)] = [:]

  public func definition() -> ModuleDefinition {
    Name("CallTracker")
    Events("callRinging", "callAnswered", "callEnded")

    OnCreate {
      self.observer.setDelegate(self, queue: DispatchQueue.main)
    }

    AsyncFunction("getHistory") { (limit: Int) -> [[String: Any]] in
      let list = UserDefaults.standard.array(forKey: Self.historyKey) as? [[String: Any]] ?? []
      return Array(list.prefix(limit))
    }
  }

  public func callObserver(_ callObserver: CXCallObserver, callChanged call: CXCall) {
    let id = call.uuid
    if active[id] == nil {
      active[id] = (Date(), nil, call.isOutgoing)
      if !call.isOutgoing && !call.hasConnected && !call.hasEnded {
        sendEvent("callRinging", ["number": NSNull(), "name": NSNull()])
      }
    }
    if call.hasConnected, active[id]?.connected == nil {
      active[id]?.connected = Date()
      sendEvent("callAnswered", [:])
    }
    if call.hasEnded, let s = active[id] {
      let type = s.outgoing ? "outgoing" : (s.connected != nil ? "incoming" : "missed")
      let duration = s.connected.map { Int(Date().timeIntervalSince($0)) } ?? 0
      let entry: [String: Any] = [
        "id": id.uuidString,
        "number": "",
        "name": NSNull(),
        "type": type,
        "timestamp": s.start.timeIntervalSince1970 * 1000,
        "duration": duration,
      ]
      var list = UserDefaults.standard.array(forKey: Self.historyKey) as? [[String: Any]] ?? []
      list.insert(entry, at: 0)
      if list.count > 1000 { list = Array(list.prefix(1000)) }
      UserDefaults.standard.set(list, forKey: Self.historyKey)
      active.removeValue(forKey: id)
      sendEvent("callEnded", [:])
    }
  }
}
