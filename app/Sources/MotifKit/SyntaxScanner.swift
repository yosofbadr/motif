import Foundation

/// A small tokenizer for the languages components are written in (TSX, CSS, Vue).
/// It only needs to be good enough to colour code, so it never fails: anything
/// it does not know stays plain.
public enum SyntaxScanner {
    public enum Kind: Sendable { case comment, string, keyword, number, tag, type }

    public struct Token: Sendable, Equatable {
        public let kind: Kind
        public let range: NSRange
    }

    private static let kinds: [(name: String, kind: Kind)] = [
        ("comment", .comment), ("string", .string), ("tag", .tag), ("keyword", .keyword), ("type", .type), ("number", .number),
    ]

    // Order matters: the first alternative that matches at a position wins.
    private static let grammar = try! NSRegularExpression(pattern: ##"""
        (?<comment> /\*[\s\S]*?\*/ | (?<![:\w])//[^\n]* | <!--[\s\S]*?--> )
        | (?<string> "(?:\\.|[^"\\\n])*" | '(?:\\.|[^'\\\n])*' | `(?:\\[\s\S]|[^`\\])*` )
        | (?<tag> (?<=<)/?[A-Za-z][\w.]*(?=[\s/>]) )
        | (?<keyword> (?<![\w.$-])(?:import|export|from|default|const|let|var|function|return|if|else|for|while|do|switch|case|break|continue|new|typeof|instanceof|in|of|as|async|await|class|extends|interface|type|enum|null|undefined|true|false|void|this|throw|try|catch|finally|satisfies|readonly|keyof)(?![\w$-]) )
        | (?<type> (?<![\w$])[A-Z]\w*[a-z]\w*\b )
        | (?<number> (?<![\w$\#-])\d[\d_]*(?:\.\d+)?(?:px|r?em|%|m?s|deg|vh|vw|fr)?(?!\w) )
        """##, options: .allowCommentsAndWhitespace)

    public static func tokens(in code: String) -> [Token] {
        grammar.matches(in: code, range: NSRange(location: 0, length: (code as NSString).length)).compactMap { match in
            kinds.lazy
                .map { Token(kind: $0.kind, range: match.range(withName: $0.name)) }
                .first { $0.range.location != NSNotFound }
        }
    }
}
