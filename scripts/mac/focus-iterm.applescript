-- "Open window" for iTerm: shows the tab whose tty is in DASH_TTY. Answers "found" or "none". Changes nothing else.
set want to "/dev/" & (system attribute "DASH_TTY")
tell application "iTerm"
	repeat with w in windows
		repeat with t in tabs of w
			repeat with s in sessions of t
				if tty of s is want then
					select w
					select t
					select s
					activate
					return "found"
				end if
			end repeat
		end repeat
	end repeat
end tell
return "none"
