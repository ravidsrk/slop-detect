class SlopDetect < Formula
  desc "Native zero-Node deterministic auditor for Design, Copy, DESIGN.md, Craft, and AEO"
  homepage "https://slop-detect.com"
  version "0.1.0"
  license "MIT"

  on_macos do
    if Hardware::CPU.arm?
      url "https://github.com/ravidsrk/slop-detect/releases/download/engine-v0.1.0/slop-detect-darwin-arm64"
      sha256 "de3c4e3b107203335955aa0cc0f8d55b8200ae5dbbdf8fab493109940c13c88a"
    else
      url "https://github.com/ravidsrk/slop-detect/releases/download/engine-v0.1.0/slop-detect-darwin-x64"
      sha256 "1b42be042e400ee185d97553ff3544891c35029e8d9453afef5cc6269e159934"
    end
  end

  on_linux do
    if Hardware::CPU.arm?
      url "https://github.com/ravidsrk/slop-detect/releases/download/engine-v0.1.0/slop-detect-linux-arm64"
      sha256 "cbb29629ced0cca005dac13386ce5b6351be2d8208909f997582635824f4e0cb"
    else
      url "https://github.com/ravidsrk/slop-detect/releases/download/engine-v0.1.0/slop-detect-linux-x64"
      sha256 "78cff47b0ad2e1e491ec01218dd40527103771691eee6c6564d5b87b0a5f1894"
    end
  end

  def install
    bin.install Dir["slop-detect-*"].first => "slop-detect"
  end

  test do
    assert_match "slop-detect-engine #{version}", shell_output("#{bin}/slop-detect engine-probe")
  end
end
