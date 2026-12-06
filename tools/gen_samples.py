import json, os

GRAPH_ID = "nanoengine@1.0.0"

def inline(mode, value, touched=True, **extra):
    st = {"mode": mode, "value": value, "touched": touched}
    st.update(extra)
    return st

def state_object():
    return {"mode": "object", "objectRef": {"kind": "self", "name": ""}}

# ---------------- Sample 1: joystick -> ship velocity ----------------
joystick = {
    "id": "joyMain", "type": "joystick", "name": "Joystick", "x": 30, "y": 120,
    "w": 140, "h": 140, "radius": 10, "color": "#121722", "opacity": 1,
    "rotation": 0, "scale": 1, "stick": {"x": 0, "y": 0}, "pressed": False,
}

graph1 = {
    "id": GRAPH_ID,
    "nodes": {
        "1": {
            "id": 1, "data": {}, "inputs": {},
            "outputs": {"out": {"connections": [{"node": 2, "input": "execIn", "data": {}}]}},
            "position": [40, 40], "name": "OnUpdate",
        },
        "2": {
            "id": 2,
            "data": {"inputs": {
                "target": state_object(),
                "vx": inline("inline", "0"),
                "vy": inline("inline", "0"),
            }},
            "inputs": {
                "execIn": {"connections": [{"node": 1, "output": "out", "data": {}}]},
                "target": {"connections": []},
                "vx": {"connections": [{"node": 3, "output": "out", "data": {}}]},
                "vy": {"connections": [{"node": 4, "output": "out", "data": {}}]},
            },
            "outputs": {"execOut": {"connections": []}},
            "position": [420, 60], "name": "SetVelocity",
        },
        "3": {
            "id": 3,
            "data": {"inputs": {
                "a": inline("math", "0", op="multiply", operands=[{"value": "0"}, {"value": "200"}]),
                "b": inline("inline", "200"),
            }},
            "inputs": {
                "a": {"connections": [{"node": 5, "output": "x", "data": {}}]},
                "b": {"connections": []},
            },
            "outputs": {"out": {"connections": [{"node": 2, "input": "vx", "data": {}}]}},
            "position": [180, 200], "name": "Multiply",
        },
        "4": {
            "id": 4,
            "data": {"inputs": {
                "a": inline("math", "0", op="multiply", operands=[{"value": "0"}, {"value": "200"}]),
                "b": inline("inline", "200"),
            }},
            "inputs": {
                "a": {"connections": [{"node": 5, "output": "y", "data": {}}]},
                "b": {"connections": []},
            },
            "outputs": {"out": {"connections": [{"node": 2, "input": "vy", "data": {}}]}},
            "position": [180, 300], "name": "Multiply",
        },
        "5": {
            "id": 5,
            "data": {"uiId": "joyMain"},
            "inputs": {},
            "outputs": {
                "x": {"connections": [{"node": 3, "input": "a", "data": {}}]},
                "y": {"connections": [{"node": 4, "input": "a", "data": {}}]},
                "pressed": {"connections": []},
            },
            "position": [40, 200], "name": "GetJoystick",
        },
    },
}

ship1 = {
    "id": "player", "name": "Player Ship", "kind": "ship",
    "x": 0, "y": 60, "rotation": 0, "scale": 1, "z": 3, "size": 1,
    "color": "#7cf7c4", "behaviors": ["followCamera"], "vx": 0, "vy": 0, "graph": "main",
}

scene1 = {
    "name": "Sample Joystick Ship",
    "background": "#0d1018",
    "camera": {"x": 0, "y": 0, "zoom": 1},
    "scripts": {},
    "nodes": [ship1],
    "_uis": [{"id": "main", "name": "Main UI", "data": [joystick]}],
    "_activeUI": "main",
    "ui": [joystick],
    "uiVisible": True,
    "activeGraph": "main",
    "graphs": {"main": graph1},
    "graph": graph1,
    "_meta": {"mode": "native"},
}

# ---------------- Sample 2: UI buttons -> object velocity ----------------
btnRight = {
    "id": "btnRight", "type": "button", "name": "Nút Phải", "text": "Phải →",
    "x": 170, "y": 120, "w": 120, "h": 48, "radius": 8, "color": "#17312c",
    "opacity": 1, "rotation": 0, "scale": 1,
}
btnLeft = {
    "id": "btnLeft", "type": "button", "name": "Nút Trái", "text": "← Trái",
    "x": 20, "y": 120, "w": 120, "h": 48, "radius": 8, "color": "#17312c",
    "opacity": 1, "rotation": 0, "scale": 1,
}

graph2 = {
    "id": GRAPH_ID,
    "nodes": {
        "1": {
            "id": 1, "data": {"uiId": "btnRight"},
            "inputs": {},
            "outputs": {"out": {"connections": [{"node": 2, "input": "execIn", "data": {}}]}},
            "position": [40, 40], "name": "OnButtonClick",
        },
        "2": {
            "id": 2,
            "data": {"inputs": {
                "target": state_object(),
                "vx": inline("inline", "150"),
                "vy": inline("inline", "0"),
            }},
            "inputs": {
                "execIn": {"connections": [{"node": 1, "output": "out", "data": {}}]},
                "target": {"connections": []},
                "vx": {"connections": []},
                "vy": {"connections": []},
            },
            "outputs": {"execOut": {"connections": []}},
            "position": [300, 40], "name": "SetVelocity",
        },
        "3": {
            "id": 3, "data": {"uiId": "btnLeft"},
            "inputs": {},
            "outputs": {"out": {"connections": [{"node": 4, "input": "execIn", "data": {}}]}},
            "position": [40, 200], "name": "OnButtonClick",
        },
        "4": {
            "id": 4,
            "data": {"inputs": {
                "target": state_object(),
                "vx": inline("inline", "-150"),
                "vy": inline("inline", "0"),
            }},
            "inputs": {
                "execIn": {"connections": [{"node": 3, "output": "out", "data": {}}]},
                "target": {"connections": []},
                "vx": {"connections": []},
                "vy": {"connections": []},
            },
            "outputs": {"execOut": {"connections": []}},
            "position": [300, 200], "name": "SetVelocity",
        },
    },
}

box2 = {
    "id": "box", "name": "Box", "kind": "circle",
    "x": 0, "y": 0, "rotation": 0, "scale": 1, "z": 1, "radius": 42,
    "color": "#ff9f68", "behaviors": [], "vx": 0, "vy": 0, "graph": "main",
}

scene2 = {
    "name": "Sample UI Buttons",
    "background": "#0d1018",
    "camera": {"x": 0, "y": 0, "zoom": 1},
    "scripts": {},
    "nodes": [box2],
    "_uis": [{"id": "main", "name": "Main UI", "data": [btnLeft, btnRight]}],
    "_activeUI": "main",
    "ui": [btnLeft, btnRight],
    "uiVisible": True,
    "activeGraph": "main",
    "graphs": {"main": graph2},
    "graph": graph2,
    "_meta": {"mode": "native"},
}

base = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "projects")

os.makedirs(os.path.join(base, "sample-joystick-ship", "assets"), exist_ok=True)
os.makedirs(os.path.join(base, "sample-ui-buttons", "assets"), exist_ok=True)

for pid, sc in (("sample-joystick-ship", scene1), ("sample-ui-buttons", scene2)):
    with open(os.path.join(base, pid, "scene.json"), "w") as f:
        json.dump(sc, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print("wrote", pid)
