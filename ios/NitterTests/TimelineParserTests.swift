import XCTest
@testable import Nitter

final class TimelineParserTests: XCTestCase {

    private var timeline: Timeline!

    override func setUpWithError() throws {
        let url = try XCTUnwrap(
            Bundle(for: Self.self).url(forResource: "timeline", withExtension: "html"),
            "fixture timeline.html missing"
        )
        let html = try String(contentsOf: url, encoding: .utf8)
        timeline = try TimelineParser.parse(
            html: html,
            baseURL: try XCTUnwrap(URL(string: "https://nitter.click"))
        )
    }

    func testServerISODateWithFractionalSeconds() throws {
        let date = try XCTUnwrap(ServerTweet.parseDate("2026-07-20T20:33:00.000Z"))
        XCTAssertEqual(date.timeIntervalSince1970, 1_784_579_580, accuracy: 0.001)
        let account = APIClient.ServerAccount(
            username: "nasa",
            display_name: "NASA",
            avatar_url: nil,
            last_fetched_at: "2026-07-21 02:15:30",
            fetch_error: nil,
            created_at: nil
        )
        let fetchedDate = try XCTUnwrap(account.lastFetchedDate)
        XCTAssertEqual(fetchedDate.timeIntervalSince1970, 1_784_600_130, accuracy: 0.001)
    }

    func testParsesAllRealTweetsAndSkipsShowMore() {
        XCTAssertEqual(timeline.tweets.count, 3)
        XCTAssertEqual(
            timeline.tweets.map(\.id),
            ["1948123456789012345", "1949000000000000001", "1949500000000000002"]
        )
    }

    func testAccountInfoFromProfileCard() {
        let account = timeline.account
        XCTAssertEqual(account?.handle, "NASA")
        XCTAssertEqual(account?.name, "NASA")
        XCTAssertEqual(account?.avatarURL?.absoluteString,
                       "https://pbs.twimg.com/profile_images/13235879/nasa_400x400.jpg")
    }

    func testProfileCardPreferredOverFirstTweetAuthor() throws {
        // First timeline item is a SpaceX retweet; the account must still be
        // the profile owner (NASA) from the profile card.
        let html = """
        <div class="profile-card">
          <a class="profile-card-fullname" href="/NASA">NASA</a>
          <a class="profile-card-username" href="/NASA">@NASA</a>
        </div>
        <div class="timeline">
          <div class="timeline-item " data-username="SpaceX">
            <a class="tweet-link" href="/SpaceX/status/1949000000000000001#m"></a>
            <div class="tweet-body">
              <div class="tweet-header">
                <div class="tweet-name-row">
                  <div class="fullname-and-username">
                    <a class="fullname" href="/SpaceX">SpaceX</a>
                    <a class="username" href="/SpaceX">@SpaceX</a>
                  </div>
                  <span class="tweet-date"><a href="/SpaceX/status/1949000000000000001#m" title="Jul 18, 2026 &#183; 9:05 AM UTC">7h</a></span>
                </div>
              </div>
              <div class="tweet-content media-body" dir="auto">hi</div>
            </div>
          </div>
        </div>
        """
        let parsed = try TimelineParser.parse(html: html, baseURL: URL(string: "https://nitter.click")!)
        XCTAssertEqual(parsed.account?.handle, "NASA")
        XCTAssertEqual(parsed.tweets.first?.authorHandle, "SpaceX")
    }

    func testExpandsTruncatedLinkText() throws {
        let html = """
        <div class="timeline-item" data-username="author">
          <a class="tweet-link" href="/author/status/123"></a>
          <div class="tweet-body">
            <div class="tweet-header"><a class="fullname">Author</a><a class="username">@author</a></div>
            <div class="tweet-content">Visit <a href="https://example.com/full/path">example.com/full…</a></div>
          </div>
        </div>
        """
        let parsed = try TimelineParser.parse(
            html: html,
            baseURL: XCTUnwrap(URL(string: "https://nitter.click"))
        )
        XCTAssertEqual(parsed.tweets.first?.text, "Visit https://example.com/full/path")
    }

    func testPinnedTweetFields() {
        let pinned = timeline.tweets[0]
        XCTAssertTrue(pinned.isPinned)
        XCTAssertNil(pinned.retweetedBy)
        XCTAssertEqual(pinned.authorName, "NASA")
        XCTAssertEqual(pinned.authorHandle, "NASA")
        XCTAssertEqual(pinned.statusURL?.absoluteString,
                       "https://nitter.click/NASA/status/1948123456789012345")
        XCTAssertTrue(pinned.text.contains("Welcome to our pinned post."))
        XCTAssertTrue(pinned.text.contains("mission"))
        XCTAssertEqual(pinned.replyCount, 42)
        XCTAssertEqual(pinned.retweetCount, 128)
        XCTAssertEqual(pinned.likeCount, 1024)
        XCTAssertEqual(pinned.viewCount, 96500)
    }

    func testDateParsing() throws {
        let date = try XCTUnwrap(timeline.tweets[1].date)
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try XCTUnwrap(TimeZone(identifier: "UTC"))
        let components = calendar.dateComponents([.year, .month, .day, .hour, .minute], from: date)
        XCTAssertEqual(components.year, 2026)
        XCTAssertEqual(components.month, 7)
        XCTAssertEqual(components.day, 18)
        XCTAssertEqual(components.hour, 9)
        XCTAssertEqual(components.minute, 5)
    }

    func testRetweetHeaderAndPhotos() {
        let retweet = timeline.tweets[1]
        XCTAssertEqual(retweet.retweetedBy, "NASA")
        XCTAssertFalse(retweet.isPinned)
        XCTAssertEqual(retweet.photoURLs.count, 2)
        XCTAssertEqual(
            retweet.photoURLs.first?.absoluteString,
            "https://nitter.click/pic/pbs.twimg.com%2Fmedia%2Faaa.jpg?name=small&format=webp"
        )
        XCTAssertNil(retweet.videoPosterURL)
        // Empty stat text parses as zero.
        XCTAssertEqual(retweet.retweetCount, 0)
    }

    func testVideoAndQuote() {
        let tweet = timeline.tweets[2]
        XCTAssertEqual(tweet.videoPosterURL?.absoluteString,
                       "https://nitter.click/pic/pbs.twimg.com%2Fext_tw_video_thumb%2Fxyz.jpg?name=small")
        XCTAssertEqual(tweet.videoURL?.absoluteString,
                       "https://nitter.click/video/vid.twimg.com%2Fext_tw_video%2Fxyz%2Fpu%2Fvid%2Favc1%2F640x360%2Fabc.mp4")
        XCTAssertTrue(tweet.photoURLs.isEmpty)
        XCTAssertEqual(tweet.quotedText, "Congratulations on the launch!")
        XCTAssertEqual(tweet.quotedHandle, "ESA")
        XCTAssertEqual(tweet.quotedTweet?.id, "1949000000000000099")
        XCTAssertEqual(tweet.quotedTweet?.authorName, "European Space Agency")
        XCTAssertEqual(tweet.quotedTweet?.authorHandle, "ESA")
        XCTAssertEqual(tweet.quotedTweet?.text, "Congratulations on the launch!")
        XCTAssertEqual(tweet.quotedTweet?.statusURL?.absoluteString,
                       "https://nitter.click/ESA/status/1949000000000000099")
        XCTAssertEqual(tweet.quotedTweet?.avatarURL?.absoluteString,
                       "https://nitter.click/pic/esa-avatar.jpg")
        XCTAssertEqual(tweet.quotedTweet?.photoURLs.map(\.absoluteString),
                       ["https://nitter.click/pic/esa-launch.jpg"])
        XCTAssertEqual(tweet.quotedTweet?.date?.timeIntervalSince1970, 1_784_381_400)
        XCTAssertEqual(tweet.replyCount, 0)
        XCTAssertEqual(tweet.viewCount, 0)
    }

    func testMediaOnlyQuotedVideoIsSeparateFromCommentAttachments() throws {
        for wrapped in [false, true] {
            let html = """
            <div class="timeline-item" data-username="alice"><a class="tweet-link" href="/alice/status/111"></a>
              <div class="tweet-body"><div class="tweet-header"><a class="username">@alice</a></div>
                <div class="tweet-content">My comment</div>
                <div class="attachments"><div class="attachment"><a class="still-image"><img src="/pic/comment.jpg"></a></div></div>
                <div class="quote"><a class="quote-link" href="/original/status/222#m"></a>
                  <a class="fullname">Original Author</a><div class="quote-text"></div>
                  \(wrapped ? "<div class=\"quote-media-container\">" : "")
                  <div class="attachments"><div class="attachment"><img src="/pic/poster.jpg">
                    <a class="video-download" href="/video/token/https%3A%2F%2Fvideo.twimg.com%2Foriginal.mp4"></a>
                  </div></div>
                  \(wrapped ? "</div>" : "")
                </div>
              </div>
            </div>
            """
            let post = try XCTUnwrap(TimelineParser.parse(
                html: html, baseURL: XCTUnwrap(URL(string: "https://instance.example"))
            ).tweets.first)
            XCTAssertEqual(post.text, "My comment")
            XCTAssertEqual(post.photoURLs.map(\.absoluteString), ["https://instance.example/pic/comment.jpg"])
            XCTAssertNil(post.videoURL)
            XCTAssertEqual(post.quotedTweet?.text, "")
            XCTAssertEqual(post.quotedTweet?.authorHandle, "original")
            XCTAssertEqual(post.quotedTweet?.videoPosterURL?.absoluteString, "https://instance.example/pic/poster.jpg")
            XCTAssertEqual(post.quotedTweet?.videoURL?.absoluteString, "https://video.twimg.com/original.mp4")
        }
    }

    func testQuotedPhotosStaySeparateFromCommentAttachmentsWithEitherMarkup() throws {
        for wrapped in [false, true] {
            let media = """
            <div class="attachments"><div class="gallery-row">
              <div class="attachment"><a class="still-image"><img src="/pic/original-one.jpg"></a></div>
              <div class="attachment"><a class="still-image"><img src="/pic/original-two.jpg"></a></div>
            </div></div>
            """
            let html = """
            <div class="timeline-item" data-username="alice"><a class="tweet-link" href="/alice/status/111"></a>
              <div class="tweet-body"><div class="tweet-header"><a class="username">@alice</a></div>
                <div class="tweet-content">My comment</div>
                <div class="attachments"><div class="attachment"><a class="still-image"><img src="/pic/comment.jpg"></a></div></div>
                <div class="quote quote-big"><a class="quote-link" href="/original/status/222#m"></a>
                  <a class="fullname">Original Author</a><a class="username">@original</a>
                  <div class="quote-text">Original pictures</div>
                  \(wrapped ? "<div class=\"quote-media-container\">\(media)</div>" : media)
                </div>
              </div>
            </div>
            """
            let post = try XCTUnwrap(TimelineParser.parse(
                html: html, baseURL: XCTUnwrap(URL(string: "https://instance.example"))
            ).tweets.first)
            XCTAssertEqual(post.photoURLs.map(\.absoluteString), ["https://instance.example/pic/comment.jpg"])
            XCTAssertEqual(post.quotedTweet?.photoURLs.map(\.absoluteString), [
                "https://instance.example/pic/original-one.jpg",
                "https://instance.example/pic/original-two.jpg",
            ])
            XCTAssertNil(post.videoURL)
        }
    }

    func testServerQuotesDecodeAndOlderServerResponsesRemainCompatible() throws {
        let json = """
        {
          "id":"111","authorName":"Alice","authorHandle":"alice","text":"Comment",
          "replyCount":0,"retweetCount":0,"likeCount":0,"viewCount":0,"photoURLs":[],"isPinned":false,
          "quotedText":"Original","quotedHandle":"original",
          "quotedTweet":{
            "id":"222","authorName":"Original Author","authorHandle":"original","text":"Original",
            "date":"2026-07-18T13:30:00.000Z","statusURL":"https://xnotme.com/original/status/222",
            "photoURLs":["https://reader.example/photo.jpg"],"videoURL":"https://reader.example/video.mp4"
          }
        }
        """
        let data = Data(json.utf8)
        let post = try JSONDecoder().decode(ServerTweet.self, from: data).toTweet()
        XCTAssertEqual(post.quotedTweet?.id, "222")
        XCTAssertEqual(post.quotedTweet?.photoURLs.first?.absoluteString, "https://reader.example/photo.jpg")
        XCTAssertEqual(post.quotedTweet?.videoURL?.absoluteString, "https://reader.example/video.mp4")
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        legacy.removeValue(forKey: "quotedTweet")
        let old = try JSONDecoder().decode(ServerTweet.self, from: JSONSerialization.data(withJSONObject: legacy)).toTweet()
        XCTAssertNil(old.quotedTweet)
        XCTAssertEqual(old.quotedText, "Original")
    }

    func testReplyParentMediaDecodesAndOlderTextOnlyPreviewsRemainCompatible() throws {
        let json = """
        {
          "id":"2129107106100080734","authorName":"Jack","authorHandle":"JackRhysider","text":"A reply",
          "replyCount":0,"retweetCount":0,"likeCount":0,"viewCount":0,"photoURLs":[],"isPinned":false,
          "parent":{
            "id":"2128996420044927223","authorName":"Original Author","authorHandle":"_MG_","text":"Original",
            "photoURLs":["https://reader.example/parent.jpg"],
            "videoPosterURL":"https://reader.example/poster.jpg","videoURL":"https://reader.example/video.mp4"
          }
        }
        """
        let data = Data(json.utf8)
        let post = try JSONDecoder().decode(ServerTweet.self, from: data).toTweet()
        let parent = try XCTUnwrap(post.parent)
        XCTAssertEqual(parent.photoURLs?.first?.absoluteString, "https://reader.example/parent.jpg")
        XCTAssertEqual(parent.videoPosterURL?.absoluteString, "https://reader.example/poster.jpg")
        XCTAssertEqual(parent.videoURL?.absoluteString, "https://reader.example/video.mp4")
        var legacy = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        var oldParent = try XCTUnwrap(legacy["parent"] as? [String: Any])
        for key in ["photoURLs", "videoPosterURL", "videoURL"] { oldParent.removeValue(forKey: key) }
        legacy["parent"] = oldParent
        let old = try JSONDecoder().decode(ServerTweet.self, from: JSONSerialization.data(withJSONObject: legacy)).toTweet()
        XCTAssertEqual(old.parent?.text, "Original")
        XCTAssertEqual(old.parent?.photoURLs, [])
        let oldCache = try JSONDecoder().decode(TweetPreview.self, from: JSONSerialization.data(withJSONObject: oldParent))
        XCTAssertNil(oldCache.photoURLs)
        XCTAssertEqual(oldCache.text, "Original")
    }

    func testCurrentVideoDownloadMarkup() throws {
        let html = """
        <div class="timeline-item" data-username="alice">
          <a class="tweet-link" href="/alice/status/222"></a>
          <div class="tweet-body">
            <div class="tweet-header"><a class="fullname">Alice</a><a class="username">@alice</a></div>
            <div class="tweet-content">Video post</div>
            <div class="attachments card"><div class="gallery-video"><div class="attachment">
              <img src="/pic/amplify_video_thumb%2Fposter.jpg%3Fname%3Dsmall">
              <a class="video-download" href="/video/TOKEN/https%3A%2F%2Fvideo.twimg.com%2Fclip.mp4"></a>
            </div></div></div>
          </div>
        </div>
        """
        let tweet = try XCTUnwrap(TimelineParser.parse(
            html: html,
            baseURL: XCTUnwrap(URL(string: "https://nitter.click"))
        ).tweets.first)
        XCTAssertEqual(tweet.videoPosterURL?.absoluteString,
                       "https://nitter.click/pic/amplify_video_thumb%2Fposter.jpg%3Fname%3Dsmall")
        XCTAssertEqual(tweet.videoURL?.absoluteString,
                       "https://video.twimg.com/clip.mp4")
    }

    func testGarbageHTMLReturnsEmptyTimeline() throws {
        let empty = try TimelineParser.parse(
            html: "<html><body><p>nothing here</p></body></html>",
            baseURL: URL(string: "https://nitter.click")!
        )
        XCTAssertTrue(empty.tweets.isEmpty)
        XCTAssertNil(empty.account)
    }
}
