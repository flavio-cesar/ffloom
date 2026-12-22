// Command chains whose arguments must match fluent-ffmpeg 2.1.3. Each function receives the
// library, builds a command and returns it. Expected values: scripts/record-fluent-args.mjs.
const out = (c) => c.output("out.mp4");

export const chains = {
  "convert with codecs, bitrates and size": (f) =>
    out(f("in.mp4").videoCodec("libx264").videoBitrate(2500).audioCodec("aac").audioBitrate("192k").size("1280x720")),
  "bitrate given as text without unit": (f) => out(f("in.mp4").videoBitrate("1000").audioBitrate("128")),
  "constant bitrate": (f) => out(f("in.mp4").videoBitrate("1000k", true)),
  "audio options": (f) =>
    out(f("in.mp4").audioChannels(2).audioFrequency(44100).audioQuality(3).noVideo().toFormat("mp3")),
  "noAudio drops earlier audio settings": (f) =>
    out(f("in.mp4").audioCodec("aac").audioFilters("volume=0.5").noAudio()),
  "noVideo drops earlier video settings": (f) =>
    out(f("in.mp4").videoCodec("libx264").videoFilters("hflip").noVideo()),
  "crop runs before size": (f) => out(f("in.mp4").videoFilters("crop=100:100").size("50x50")),
  "size keeps ratio by width": (f) => out(f("in.mp4").size("641x?")),
  "size keeps ratio by height": (f) => out(f("in.mp4").size("?x481")),
  "size in percent": (f) => out(f("in.mp4").size("50%")),
  "size, last one wins": (f) => out(f("in.mp4").size("640x480").size("320x240")),
  "size with aspect as text": (f) => out(f("in.mp4").size("640x?").aspect("4:3")),
  "size with aspect as number": (f) => out(f("in.mp4").aspect(1.5).size("?x480")),
  "aspect alone does nothing": (f) => out(f("in.mp4").aspect("16:9")),
  "autopad default": (f) => out(f("in.mp4").size("640x480").autopad()),
  "autopad color": (f) => out(f("in.mp4").size("640x480").autopad("white")),
  "autopad color as second argument": (f) => out(f("in.mp4").autopad(true, "#35A5FF").size("640x480")),
  "autopad with aspect": (f) => out(f("in.mp4").size("640x?").aspect("4:3").autopad("red")),
  "autopad turned off": (f) => out(f("in.mp4").size("640x480").autopad().autopad(false)),
  "autopad without a fixed box": (f) => out(f("in.mp4").size("640x?").autopad()),
  "keep display aspect ratio": (f) => out(f("in.mp4").keepDAR()),
  "input options in every form": (f) =>
    out(f("in.mp4").inputOptions("-re").inputOptions("-ss 10").inputOptions(["-r 25", "-an"]).inputOptions("-f", "mp4")),
  "output options in every form": (f) =>
    out(
      f("in.mp4")
        .outputOptions("-preset fast")
        .outputOptions(["-crf 23", "-movflags", "+faststart"])
        .outputOptions("-metadata", "title=My Movie")
        .outputOptions(["-tune", 12])
    ),
  "input format, rate, seek and native": (f) =>
    out(f("in.raw").inputFormat("rawvideo").inputFps(29.7).seekInput(134.5).seekInput("2:14.500").native()),
  "loop with duration": (f) => out(f("in.png").loop(5)),
  "loop without duration": (f) => out(f("in.png").loop()),
  "output seek, duration, frames and fps": (f) => out(f("in.mp4").seek("1:00").duration("2:14.500").frames(240).fps(24)),
  "several inputs with their own options": (f) =>
    out(f("a.mp4").inputOptions("-t 3").input("b.mp3").seekInput(2).addInput("c.png").loop()),
  "several outputs with their own options": (f) =>
    f("in.avi")
      .output("a.mp4").audioCodec("aac").size("320x200")
      .output("b.mp3").noVideo().audioBitrate(96),
  "network output has no overwrite flag": (f) => f("in.mp4").format("flv").output("rtmp://localhost/live"),
  "video filters in every form": (f) =>
    out(
      f("in.mp4")
        .videoFilters("fade=in:0:30")
        .videoFilters("fade=in:0:30", "pad=640:480:0:40:violet")
        .videoFilters(["hflip", "vflip"])
        .videoFilters({ filter: "scale", options: "640:480" })
        .videoFilters({ filter: "setpts", options: 1 }, { filter: "pad", options: [640, 480, 0, 40, "violet"] })
        .videoFilters([{ filter: "null", options: {} }, { filter: "drawbox", options: { x: 1, color: "red" } }])
    ),
  "filter values escaped by the caller": (f) =>
    out(
      f("in.mp4").videoFilters({
        filter: "drawtext",
        options: {
          fontfile: "C\\:/Windows/Fonts/arial.ttf",
          text: "Hello World",
          enable: "between(t,1,2)",
          x: "(w-text_w)/2",
        },
      })
    ),
  "audio filters in every form": (f) =>
    out(f("in.mp4").audioFilters("volume=0.5", "silencedetect=n=-50dB:d=5").audioFilters({ filter: "atempo", options: 2 })),
  "complex filter with links": (f) =>
    out(
      f("a.mp4").input("b.mp4").complexFilter(
        [
          "[0:v]scale=640:480[rescaled]",
          { filter: "split", options: "3", inputs: "rescaled", outputs: ["r", "g", "b"] },
          { filter: "overlay", options: { x: 10, y: "main_h/2" }, inputs: ["r", "[1:v]"], outputs: "[red]" },
        ],
        ["red", "[g]"]
      )
    ),
  "second complex filter replaces the first": (f) =>
    out(f("in.mp4").complexFilter("hflip[a]", "a").complexFilter("vflip[b]", "b")),
  "map wraps link labels": (f) => out(f("in.mp4").complexFilter("[0:v]hflip[v]").map("v").map("[a]")),
  "preset function": (f) => out(f("in.mp4").preset((c) => c.format("avi").size("720x?"))),
  "options object with source": (f) => out(f({ source: "in.mp4", timeout: 5 }).fps(10)),
  "clone before outputs": (f) => out(f("in.mp4").size("50%").audioCodec("aac").videoFilters("hflip").clone().fps(5)),
  "long names": (f) =>
    f("in.mp4")
      .mergeAdd("b.mp4").fromFormat("mp4").withInputFPS(25).withNativeFramerate().setStartTime(3)
      .withInputOption("-an").addOutput("o.mp4").withVideoCodec("libx264").withVideoBitrate("1k")
      .withVideoFilter("hflip").withFPSOutput(10).takeFrames(3).setSize("10x10").setAspectRatio(1)
      .applyAutoPadding(true, "blue").withAudioCodec("aac").withAudioBitrate(1).withAudioChannels(1)
      .withAudioFrequency(8000).withAudioQuality(1).withAudioFilter("anull").withOutputFormat("mp4")
      .setDuration(3).seekOutput(1).addOption("-x", "y").withOptions(["-z 1"]).filterGraph("null")
      .usingPreset((c) => c.addOutputOption("-w")),
};
