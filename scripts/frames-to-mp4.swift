// Encodes the demo recorder's frames into a crisp H.264 MP4 with macOS's own AVFoundation (no downloads, no ffmpeg).
// Built and run by scripts/frames-to-mp4.ts:  swiftc -O frames-to-mp4.swift -o <bin>;  <bin> plan.json
// plan.json: { dir, out, width, height, fps, bitrate, frames: [{t, file}], segments: [{from, to, speed}] }
// Output frames are sampled at a constant frame rate from the (variable rate) screencast: for each output tick the latest
// captured frame at or before that moment is used, scaled with high-quality interpolation. The MP4 is not fragmented and has
// its index (moov) at the start, so it opens in QuickTime, Chrome, Drive and everything else.
import AVFoundation
import CoreGraphics
import Foundation
import ImageIO
import VideoToolbox

struct Frame: Decodable { let t: Double; let file: String }
struct Segment: Decodable { let from: Double; let to: Double; let speed: Double }
struct Plan: Decodable {
  let dir: String; let out: String; let width: Int; let height: Int; let fps: Int; let bitrate: Int
  let frames: [Frame]; let segments: [Segment]; let quality: Double
}

func fail(_ m: String) -> Never { FileHandle.standardError.write((m + "\n").data(using: .utf8)!); exit(1) }

guard CommandLine.arguments.count > 1, let data = FileManager.default.contents(atPath: CommandLine.arguments[1]) else { fail("usage: frames-to-mp4 plan.json") }
let plan = try JSONDecoder().decode(Plan.self, from: data)
let W = plan.width, H = plan.height
try? FileManager.default.removeItem(atPath: plan.out)

let writer = try AVAssetWriter(outputURL: URL(fileURLWithPath: plan.out), fileType: .mp4)
let settings: [String: Any] = [
  AVVideoCodecKey: AVVideoCodecType.h264,
  AVVideoWidthKey: W, AVVideoHeightKey: H,
  AVVideoColorPropertiesKey: [
    AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
    AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
    AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
  ],
  AVVideoCompressionPropertiesKey: [
    AVVideoAverageBitRateKey: plan.bitrate,
    AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
    AVVideoMaxKeyFrameIntervalKey: plan.fps * 2,
    AVVideoAllowFrameReorderingKey: false,
    AVVideoExpectedSourceFrameRateKey: plan.fps,
    kVTCompressionPropertyKey_Quality as String: plan.quality,
  ],
]
let input = AVAssetWriterInput(mediaType: .video, outputSettings: settings)
input.expectsMediaDataInRealTime = false
let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
  kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
  kCVPixelBufferWidthKey as String: W, kCVPixelBufferHeightKey as String: H,
])
writer.add(input)
writer.shouldOptimizeForNetworkUse = true
guard writer.startWriting() else { fail("cannot start writing: \(String(describing: writer.error))") }
writer.startSession(atSourceTime: .zero)

let space = CGColorSpace(name: CGColorSpace.sRGB)!
var cache: (idx: Int, img: CGImage)? = nil
func image(at idx: Int) -> CGImage? {
  if let c = cache, c.idx == idx { return c.img }
  let url = URL(fileURLWithPath: plan.dir).appendingPathComponent(plan.frames[idx].file) as CFURL
  guard let src = CGImageSourceCreateWithURL(url, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return nil }
  cache = (idx, img)
  return img
}

// the output timeline: each segment plays source seconds [from,to] at `speed`
var ticks: [Double] = []   // source time for every output frame
let dt = 1.0 / Double(plan.fps)
for s in plan.segments {
  let outLen = (s.to - s.from) / s.speed
  let n = Int((outLen * Double(plan.fps)).rounded())
  for i in 0..<max(n, 0) { ticks.append(s.from + Double(i) * dt * s.speed) }
}
if ticks.isEmpty { fail("empty plan") }

var fi = 0
var lastBuf: CVPixelBuffer? = nil
for (n, src) in ticks.enumerated() {
  while fi + 1 < plan.frames.count && plan.frames[fi + 1].t <= src { fi += 1 }
  while !input.isReadyForMoreMediaData { Thread.sleep(forTimeInterval: 0.002) }
  var pb: CVPixelBuffer?
  guard let pool = adaptor.pixelBufferPool, CVPixelBufferPoolCreatePixelBuffer(nil, pool, &pb) == kCVReturnSuccess, let buf = pb else { fail("no pixel buffer") }
  CVPixelBufferLockBaseAddress(buf, [])
  if let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buf), width: W, height: H, bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buf), space: space,
                         bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.premultipliedFirst.rawValue), let img = image(at: fi) {
    ctx.interpolationQuality = .high
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))
  }
  CVPixelBufferUnlockBaseAddress(buf, [])
  lastBuf = buf
  if !adaptor.append(buf, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: CMTimeScale(plan.fps))) { fail("append failed at \(n): \(String(describing: writer.error))") }
}
_ = lastBuf
input.markAsFinished()
let sem = DispatchSemaphore(value: 0)
writer.finishWriting { sem.signal() }
sem.wait()
if writer.status != .completed { fail("finish failed: \(String(describing: writer.error))") }
print("wrote \(plan.out): \(ticks.count) frames, \(String(format: "%.1f", Double(ticks.count) / Double(plan.fps))) s")
