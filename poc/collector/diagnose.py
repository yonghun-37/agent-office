"""최근 실행의 이벤트 발생·수신 시각으로 버스트가 시작된 구간을 확인한다."""

import argparse
import json
import shlex
from urllib.parse import urlsplit
from urllib.request import urlopen


def verdict(run):
    if (run.get("terminal_status") == "failed" and run.get("tool_event_count") == 0
            and run.get("terminal_elapsed_s") is not None and run["terminal_elapsed_s"] <= 5):
        return "도구가 실행되지 않고 끝남 → Open WebUI 스트리밍이 꺼져 있거나 API 클라이언트가 chat_id 없이 호출함. 웹 화면에서 스트리밍을 켜고 다시 확인"
    count = run["event_count"]
    occurred = run["occurred_span_s"]
    received = run["received_span_s"]
    tail = run["outlet_tail_span_s"]
    if (count >= 3 and occurred <= 0.5) or (count >= 4 and tail is not None and tail <= 0.5):
        return "필터가 응답이 끝난 뒤 한꺼번에 보냄 → Open WebUI 스트리밍이 꺼져 있는지 확인"
    if count >= 3 and occurred >= 2 and received <= 0.5:
        return "수집기 도착 전에 이벤트가 모였음 → 필터에서 수집기까지의 전송 경로 확인"
    if received >= 2 and run["spaced_receive_gaps"] >= 2:
        return "수집기까지는 정상(실시간 수신) → 화면이 한꺼번에 바뀐다면 브라우저까지의 프록시 버퍼링 확인"
    return "정상 (수집기에서 뚜렷한 버스트 징후 없음)"


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8790", help="수집기 기본 URL")
    parser.add_argument("--run", help="이 실행 ID만 표시")
    args = parser.parse_args(argv)
    url = args.url.rstrip("/")
    parts = urlsplit(url)
    if (parts.scheme not in {"http", "https"} or not parts.hostname or parts.username is not None
            or parts.query or parts.fragment):
        parser.error("인증 정보·쿼리·프래그먼트가 없는 HTTP(S) 수집기 주소를 지정하세요.")
    try:
        with urlopen(f"{url}/debug/runs", timeout=5) as response:
            runs = json.load(response)["runs"]
    except (OSError, ValueError, KeyError, TypeError):
        parser.exit(1, "실행 진단을 읽을 수 없습니다. 수집기 주소와 /debug/runs 제공 여부를 확인하세요.\n")

    selected = [run for run in runs if args.run is None or run["run_id"] == args.run]
    if not selected:
        print("최근 수신 기록에 해당하는 실행이 없습니다.")
        return
    for run in selected:
        name = json.dumps(run["run_id"], ensure_ascii=False)
        print(f'{name} · 이벤트 {run["event_count"]}건 · occurred_at {run["occurred_span_s"]:.3f}초'
              f' · received_at {run["received_span_s"]:.3f}초')
        print(verdict(run))
    print("브라우저 버퍼링 여부는 수집기 기록만으로 확정할 수 없습니다. 화면이 한꺼번에 바뀌면 같은 경로에서 "
          f"curl -N {shlex.quote(url + '/stream')} | grep --line-buffered '^event:' 로 delta 간격을 확인하세요.")


if __name__ == "__main__":
    main()
