import one from '../data/image-1.0.json';
import edits from '../data/image-1.1.json';

// The things each first picture had to get right.
export const keyChecks: Record<string, string> = {
  P01: '7:23 on a two-hand watch, one glass full to the brim, one empty and upside down, correct palms and thumbs.',
  P02: 'the back of the camera in the mirror with reversed lettering, a softer reflection than the red circle, a pencil bent by water.',
  P03: 'the right five cards with the right pips, four pieces on an 8 by 8 board, a straight ruler that passes under the lifted corner.',
  P04: 'three gears that mesh, one unbroken rope on a 2:1 pulley, the exact formula.',
  P05: 'bow in the left hand, glasses on the forehead, the doorway in the mirror, a clock at 4:38, three whole apples and a half.',
  P06: 'three arrows on the right parts, eight sharp faces, parallel shadows at 45 degrees.',
};

export function ImageMethod({ second }: { second: boolean }) {
  if (second) return <section className="fb-prose" aria-label="How it’s judged">
    <h2>How the editing test is scored</h2>
    <p>Run on {edits.date}. Four models each made 17 pictures across eight kinds of job: two from nothing, the rest edits.</p>
    <p>Every instruction is marked pass or fail. A step’s score is the share of its checks that passed. Steps are averaged within each kind of job, then all eight kinds count the same, so a five-step chain weighs no more than one mirror test.</p>
    <h3>What was measured, what was looked at</h3>
    <p>Transparency, colour, framing and structure were measured by software where they could be. Mirror writing, the sofa, faces and identifying marks were checked by eye at full size by an AI judge. Colour and structure checks use a common picture size.</p>
    <h3>Where each model ran</h3>
    <p>Ideogram 4.6 ran on Ideogram’s own service. Seedream 5.5, GPT Image 2.6 Sunburst and Nano Banana 3 ran on ElevenLabs, with that service’s output settings. A score belongs to the model on that service.</p>
    <h3>Can I compare this with the main test?</h3>
    <p>No. The jobs and the scoring are both different. A model scoring higher here than there hasn’t improved, and the reverse is true too.</p>
  </section>;
  return <section className="fb-prose" aria-label="How it’s judged">
    <h2>How the main test is scored</h2>
    <p>Run on {one.date}, with Nano Banana 3 added on 8 December and Muse Image 2 and Midjourney V9 on 23 December. We gave every service the same six prompts, with one try at each. Some services rewrote a prompt or couldn’t run all six, and only entries with all six get a place. No rerolls and no picking the best of several. Midjourney makes four at once, so its first one counts.</p>
    <p>Each picture gets four marks out of 10: following the prompt, lettering, anatomy and physics, and style. Its score is the average.</p>
    <h3>Key checks</h3>
    <p>Each prompt hides a few things that are easy to check and hard to fake, such as a watch at 7:23. Miss any one of them and the picture loses a quarter of its marks. The score you see on every picture and board already includes that.</p>
    <ol>{one.prompts.map(({ id, title }) => <li key={id}><strong>{title}:</strong> {keyChecks[id]}</li>)}</ol>
    <h3>Who judged</h3>
    <p>AI did, with the names hidden. Claude Opus 5.5 scored every picture from a numbered copy, up to 1,600 pixels wide, without being told which model made it. Gemini 4 Neon then marked 36 of them again, the top and bottom three for each prompt. They agreed on 31 of 36 key checks; the other five were looked at again and four became fails.</p>
    <p>GPT-6.3 Astra did the same for the models added on 23 December. It agreed on every key check but marked both higher: Muse Image 2 at 62.3% against 55.7%, and Midjourney V9 at 52.8% and 45.0% against 44.4% and 39.7%. The first judge’s score is the one published. Both sets of notes are on the pictures.</p>
    <p>When Claude marked some of the same pictures again on another day, its scores moved by up to about six points. Treat a gap of a few points as a tie.</p>
    <h3>Same model, different service</h3>
    <p>Some models appear twice because they ran on two services, and services can rewrite prompts or change settings. ElevenLabs rewrote some first prompts for Seedream 5 Pro.</p>
    <h3>The pictures here</h3>
    <p>These are web copies, up to 1,600 pixels wide. Nothing has been cropped, retouched or upscaled. We asked for 16:9, or 3:2 for the cards; some services gave a different shape.</p>
  </section>;
}
