// capture.swift — the sidebar-glass helper for this fork's custom frontend.
//
// Usage: capture <x> <y> <width> <height> <seq> <out.json>
//   Rectangle in global screen points (origin top left), i.e. the sidebar's area
//   on screen. Captures only the wallpaper layer behind it, shrinks it to a
//   16 x 384 strip, blurs it, lifts very dark wallpapers and writes
//   {"seq":…, "luma":…, "jpeg":"<base64>"} to out.json (atomically).
//
// The frontend starts this through the T3 server's terminal, so it runs under
// T3 Code's own Screen Recording permission: no entry of its own, no daemon.
import AppKit
import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import ScreenCaptureKit
import UniformTypeIdentifiers

let stripWidth = 16
let stripHeight = 384
let blurRadius = 8.0          // on the 16 x 384 strip, like a backdrop blur
let jpegQuality = 0.62
let liftBelowLuma = 120.0     // very dark wallpaper would turn the light material muddy
let liftFactor = 0.35         // v' = 255 - (255 - v) * factor, hue kept

func fail(_ code: Int32, _ message: String) -> Never {
    FileHandle.standardError.write("sidebar-glass: \(message)\n".data(using: .utf8)!)
    exit(code)
}

_ = NSApplication.shared  // initialise CoreGraphics/CGS
let args = CommandLine.arguments
guard args.count == 7,
      let x = Double(args[1]), let y = Double(args[2]),
      let w = Double(args[3]), let h = Double(args[4]), w > 0, h > 0
else { fail(2, "usage: capture <x> <y> <width> <height> <seq> <out.json>") }
let seq = args[5]
let outURL = URL(fileURLWithPath: args[6])
let rect = CGRect(x: x, y: y, width: w, height: h)

var outcome: Result<CGImage, Error>?
let done = DispatchSemaphore(value: 0)
Task {
    do {
        let content = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: true)
        guard let display = content.displays
            .filter({ $0.frame.intersects(rect) })
            .max(by: {
                let a = $0.frame.intersection(rect), b = $1.frame.intersection(rect)
                return a.width * a.height < b.width * b.height
            })
        else { throw NSError(domain: "sidebar-glass", code: 3, userInfo: [NSLocalizedDescriptionKey: "no display under the sidebar"]) }
        // Capturing the wallpaper window alone returns a stale buffer for minutes after a
        // wallpaper change, so capture the display and exclude everything else.
        func isWallpaper(_ window: SCWindow) -> Bool {
            window.owningApplication?.bundleIdentifier == "com.apple.wallpaper.agent"
                && window.frame == display.frame
        }
        let config = SCStreamConfiguration()
        config.width = display.width
        config.height = display.height
        config.showsCursor = false
        let full: CGImage
        do {
            guard content.windows.contains(where: isWallpaper) else {
                throw NSError(domain: "sidebar-glass", code: 8)
            }
            let others = content.windows.filter { !isWallpaper($0) }
            full = try await SCScreenshotManager.captureImage(
                contentFilter: SCContentFilter(display: display, excludingWindows: others), configuration: config)
        } catch {
            // macOS sometimes marks the active display's wallpaper offscreen. With no
            // wallpaper in the display filter we otherwise get grey or SCStreamError -3811.
            let all = try await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false)
            guard let wallpaper = all.windows.first(where: isWallpaper) else { throw error }
            full = try await SCScreenshotManager.captureImage(
                contentFilter: SCContentFilter(desktopIndependentWindow: wallpaper), configuration: config)
        }
        let scale = CGFloat(full.width) / display.frame.width
        let visible = rect.intersection(display.frame)
        let crop = CGRect(x: (visible.minX - display.frame.minX) * scale, y: (visible.minY - display.frame.minY) * scale,
                          width: visible.width * scale, height: visible.height * scale).integral
        guard let cut = full.cropping(to: crop) else {
            throw NSError(domain: "sidebar-glass", code: 5, userInfo: [NSLocalizedDescriptionKey: "rectangle outside the display"])
        }
        outcome = .success(cut)
    } catch { outcome = .failure(error) }
    done.signal()
}
done.wait()
guard case .success(let captured) = outcome! else {
    if case .failure(let error) = outcome! { fail(4, "capture failed: \(error)") }
    fail(4, "capture failed")
}

// Shrink to the strip (high-quality interpolation), then blur with clamped edges.
let rgb = CGColorSpace(name: CGColorSpace.sRGB)!
func context() -> CGContext {
    CGContext(data: nil, width: stripWidth, height: stripHeight, bitsPerComponent: 8, bytesPerRow: stripWidth * 4,
              space: rgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
}
let small = context()
small.interpolationQuality = .high
small.draw(captured, in: CGRect(x: 0, y: 0, width: stripWidth, height: stripHeight))
let ci = CIContext(options: [.workingColorSpace: rgb, .outputColorSpace: rgb])
let input = CIImage(cgImage: small.makeImage()!)
let blurred = input.clampedToExtent().applyingGaussianBlur(sigma: blurRadius).cropped(to: input.extent)
let out = context()
out.draw(ci.createCGImage(blurred, from: input.extent)!, in: CGRect(x: 0, y: 0, width: stripWidth, height: stripHeight))

// Mean luma; lift only very dark strips, per pixel in HSV value (hue and gradient stay).
let px = out.data!.bindMemory(to: UInt8.self, capacity: stripWidth * stripHeight * 4)
func meanLuma() -> Double {
    var r = 0.0, g = 0.0, b = 0.0
    for i in 0..<(stripWidth * stripHeight) { r += Double(px[i*4]); g += Double(px[i*4+1]); b += Double(px[i*4+2]) }
    let n = Double(stripWidth * stripHeight)
    return 0.2126 * r / n + 0.7152 * g / n + 0.0722 * b / n
}
var luma = meanLuma()
if luma < liftBelowLuma {
    for i in 0..<(stripWidth * stripHeight) {
        let r = Double(px[i*4]), g = Double(px[i*4+1]), b = Double(px[i*4+2])
        let v = max(r, g, b)
        let v2 = 255 - (255 - v) * liftFactor
        let k = v > 0 ? v2 / v : 0
        if v == 0 { px[i*4] = UInt8(v2); px[i*4+1] = UInt8(v2); px[i*4+2] = UInt8(v2); continue }
        px[i*4] = UInt8(min(255, (r * k).rounded())); px[i*4+1] = UInt8(min(255, (g * k).rounded())); px[i*4+2] = UInt8(min(255, (b * k).rounded()))
    }
    luma = meanLuma()
}

let jpeg = NSMutableData()
guard let dest = CGImageDestinationCreateWithData(jpeg, UTType.jpeg.identifier as CFString, 1, nil) else { fail(5, "jpeg encoder") }
CGImageDestinationAddImage(dest, out.makeImage()!, [kCGImageDestinationLossyCompressionQuality: jpegQuality] as CFDictionary)
guard CGImageDestinationFinalize(dest) else { fail(6, "jpeg encode failed") }

let json: [String: Any] = ["seq": seq, "luma": (luma * 10).rounded() / 10, "jpeg": (jpeg as Data).base64EncodedString()]
do {
    try JSONSerialization.data(withJSONObject: json).write(to: outURL, options: .atomic)
} catch { fail(7, "write failed: \(error)") }
