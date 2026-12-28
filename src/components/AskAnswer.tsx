import { parseProse, type Inline } from "@/lib/prose";
import { answerPieces, visibleAskAnswer } from "@/lib/ask-core";

function PathText({
  text,
  repoUrl,
  branch,
}: {
  text: string;
  repoUrl: string;
  branch: string;
}) {
  return answerPieces(text, repoUrl, branch).map((piece, index) =>
    piece.href ? (
      <a key={index} className="bb-ask-link" href={piece.href} target="_blank" rel="noreferrer">
        {piece.text}
      </a>
    ) : (
      <span key={index}>{piece.text}</span>
    ),
  );
}

function InlineRun({
  items,
  repoUrl,
  branch,
}: {
  items: Inline[];
  repoUrl: string;
  branch: string;
}) {
  return items.map((item, index) => {
    if (item.type === "strong") return <strong key={index}>{item.text}</strong>;
    if (item.type === "code") {
      const href = answerPieces(` ${item.text}`, repoUrl, branch).find(
        (piece) => piece.text === item.text && piece.href,
      )?.href;
      const code = <code>{item.text}</code>;
      return href ? (
        <a key={index} className="bb-ask-link" href={href} target="_blank" rel="noreferrer">
          {code}
        </a>
      ) : (
        <code key={index}>{item.text}</code>
      );
    }
    if (item.type === "link") {
      return (
        <a key={index} className="bb-ask-link" href={item.href} target="_blank" rel="noreferrer">
          {item.text}
        </a>
      );
    }
    return <PathText key={index} text={item.text} repoUrl={repoUrl} branch={branch} />;
  });
}

export function AskAnswer({
  text,
  repoUrl,
  branch,
}: {
  text: string;
  repoUrl: string;
  branch: string;
}) {
  const body = visibleAskAnswer(text);
  const blocks = parseProse(body);
  if (blocks.length === 0) return null;

  return (
    <div className="bb-prose bb-ask-answer">
      {blocks.map((block, index) => {
        if (block.type === "heading") {
          return (
            <h3 key={index}>
              <InlineRun items={block.inlines} repoUrl={repoUrl} branch={branch} />
            </h3>
          );
        }
        if (block.type === "list") {
          const Tag = block.ordered ? "ol" : "ul";
          return (
            <Tag key={index}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex}>
                  <span>
                    <InlineRun items={item} repoUrl={repoUrl} branch={branch} />
                  </span>
                </li>
              ))}
            </Tag>
          );
        }
        return (
          <p key={index}>
            {block.lines.map((line, lineIndex) => (
              <span key={lineIndex}>
                {lineIndex > 0 ? <br /> : null}
                <InlineRun items={line} repoUrl={repoUrl} branch={branch} />
              </span>
            ))}
          </p>
        );
      })}
    </div>
  );
}
