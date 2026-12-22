"""A stand in for Ollama and Gemini, for tests without downloading a model.

It does NOT read pictures. It gives fixed replies, chosen by the width of the
photo, so the tests know which marks must come out.

    python3 tests/mock_model.py 11500 [seconds_of_delay]
"""
import base64
import json
import sys
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from io import BytesIO

from PIL import Image

key = "test-key"
delay = 0.0
seen: list[dict] = []          # every chat request, so tests can look at them
busy_left: dict[str, int] = {}

paper_key = {"title": "General science quiz", "questions": [
    {"number": 1, "type": "mcq", "text": "Which planet is known as the red planet?", "options": 4, "marks": 1,
     "answer": "b) Mars", "keywords": ""},
    {"number": 2, "type": "numeric", "text": "What is 12 x 8?", "options": 4, "marks": 1, "answer": 96, "keywords": ""},
    {"number": 3, "type": "short", "text": "Why do plants need sunlight?", "options": 4, "marks": 3,
     "answer": "Plants use sunlight to make their food by photosynthesis.",
     "keywords": ["photosynthesis", "food", "energy"]},
]}

# students, by the width of their photo: (name, roll, [(answer, unsure)])
students = {
    900: ("Ayesha Khan", "233101", [("B", False), ("96", False), ("They make food by photosynthesis", False)]),
    901: ("Bilal Ahmed", "233102", [("(c)", False), ("96 apples", False), ("Because it is bright", False)]),
    902: ("Sana Tariq", "233103", [("b.", True), ("", False), ("", False)]),
}


def reading(width: int, pages: int) -> dict:
    name, roll, answers = students.get(width, students[900])
    return {"name": name, "roll": roll, "answers": [
        {"number": i + 1, "answer": text, "unsure": unsure, "page": min(i + 1, pages), "x": 420, "y": 250 + 200 * i}
        for i, (text, unsure) in enumerate(answers)]}


def judging(prompt: str) -> dict:
    items = json.loads(prompt.split("Items: ", 1)[1].rsplit("\nReply with JSON", 1)[0])
    return {"marks": [{"number": item["number"],
                       "score": 1 if "photosynthesis" in item["student_answer"].lower() else 0,
                       "reason": "mock judge"} for item in items]}


def answer(prompt: str, images: list[str]) -> dict:
    if "Make its answer key" in prompt:
        return paper_key
    if "Copy down what the STUDENT wrote" in prompt:
        width = Image.open(BytesIO(base64.b64decode(images[0]))).width
        return reading(width, len(images))
    return judging(prompt)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send(self, code: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path == "/api/tags":
            return self.send(200, {"models": [{"name": "qwen3.5:4b"}, {"name": "busy-once"}, {"name": "daily-limit"}]})
        if self.path.startswith("/v1beta/models/"):
            if self.headers.get("x-goog-api-key") != key:
                return self.send(400, {"error": {"message": "API key not valid"}})
            return self.send(200, {"name": self.path.rsplit("/", 1)[1]})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        gemini = self.path.startswith("/v1beta/models/")
        if gemini:
            if self.headers.get("x-goog-api-key") != key:
                return self.send(400, {"error": {"message": "API key not valid"}})
            model = self.path.split("/")[-1].split(":")[0]
            parts = body["contents"][0]["parts"]
            prompt = parts[0]["text"]
            images = [p["inline_data"]["data"] for p in parts[1:]]
        elif self.path == "/api/chat":
            model = body["model"]
            prompt = body["messages"][0]["content"]
            images = body["messages"][0].get("images", [])
        else:
            return self.send(404, {"error": "not found"})

        seen.append({"model": model, "prompt": prompt, "images": len(images), "gemini": gemini})
        if model == "daily-limit":
            return self.send(429, {"error": {"message": "quota PerDay exceeded"}})
        if model == "busy-once" and busy_left.setdefault(model, 1) > 0:
            busy_left[model] -= 1
            return self.send(429, {"error": {"message": "slow down", "details": [{"retryDelay": "1s"}]}})
        if model == "not-there":
            return self.send(404, {"error": "model 'not-there' not found"})

        time.sleep(delay)
        # real models like to wrap their json in words and fences
        text = "Here it is:\n```json\n" + json.dumps(answer(prompt, images)) + "\n```"
        if gemini:
            return self.send(200, {"candidates": [{"content": {"parts": [{"text": text}]}}]})
        self.send(200, {"message": {"role": "assistant", "content": text}, "done": True})


def serve(port: int = 0) -> ThreadingHTTPServer:
    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


if __name__ == "__main__":
    delay = float(sys.argv[2]) if len(sys.argv) > 2 else 0.0
    serve(int(sys.argv[1])).serve_forever()
